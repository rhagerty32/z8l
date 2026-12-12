import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  FOCUS_PROBE_INTERVAL_MS,
  PROGRESS_INTERVAL_MS,
  RESTART_STUCK_MESSAGE,
  RESTART_WATCHDOG_MS,
  UpdateController,
  type UpdateHost,
  type UpdateStatus,
  type UpdaterLike,
} from "./updateController.js";

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true;
  autoInstallOnAppQuit = false;
  autoRunAppAfterInstall = false;
  allowPrerelease = true;
  logger: unknown = null;
  available: string | null = "0.1.9";
  checkError: Error | null = null;
  downloadError: Error | null = null;
  quitCalls: Array<[boolean | undefined, boolean | undefined]> = [];
  quitThrows: Error | null = null;
  downloadGate: Promise<void> = Promise.resolve();
  async checkForUpdates(): ReturnType<UpdaterLike["checkForUpdates"]> {
    if (this.checkError) throw this.checkError;
    return { isUpdateAvailable: this.available !== null, updateInfo: { version: this.available ?? "0.1.8" } };
  }
  async downloadUpdate() {
    await this.downloadGate;
    if (this.downloadError) throw this.downloadError;
    return [];
  }
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean) {
    this.quitCalls.push([isSilent, isForceRunAfter]);
    if (this.quitThrows) throw this.quitThrows;
  }
}

function setup(options: { packaged?: boolean } = {}) {
  const updater = new FakeUpdater();
  let clock = 1_000;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextTimer = 1;
  const published: UpdateStatus[] = [];
  const calls: string[] = [];
  const deferred: Array<() => void> = [];
  const host: UpdateHost = {
    currentVersion: () => "0.1.8",
    packaged: () => options.packaged ?? true,
    publish: (status) => published.push(status),
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { at: clock + ms, fn });
      return id;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
    prepareToQuit: () => calls.push("prepare"),
    restartFailed: () => calls.push("failed"),
    defer: (fn) => deferred.push(fn),
  };
  const controller = new UpdateController(updater, host);
  const advance = (ms: number) => {
    clock += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= clock) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  const progress = (percent: number, total = 100_000_000) =>
    updater.emit("download-progress", {
      percent,
      transferred: Math.round((total * percent) / 100),
      total,
      bytesPerSecond: 3_100_000,
    });
  return { updater, controller, published, calls, deferred, advance, progress, timers };
}

const phases = (published: UpdateStatus[]) => published.map((s) => s.phase);

test("bind sets the updater up for a manual download with install on quit", () => {
  const { updater, controller } = setup();
  controller.bind();
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.autoRunAppAfterInstall, true);
  assert.equal(updater.allowPrerelease, false);
});

test("an available update goes checking, downloading, ready and stops there", async () => {
  const { controller, published, updater, deferred } = setup();
  const result = await controller.check();
  assert.deepEqual(phases(published), ["checking", "downloading", "ready"]);
  assert.equal(result.phase, "ready");
  assert.equal(result.version, "0.1.9");
  assert.equal(result.percent, 100);
  assert.equal(controller.hasStagedUpdate(), true);
  // It must not restart on its own. The user presses "Restart to update".
  assert.equal(updater.quitCalls.length, 0);
  assert.equal(deferred.length, 0);
});

test("nothing new reports current with the installed version", async () => {
  const { controller, updater, published } = setup();
  updater.available = null;
  const result = await controller.check();
  assert.deepEqual(phases(published), ["checking", "current"]);
  assert.equal(result.version, "0.1.8");
  assert.equal(controller.hasStagedUpdate(), false);
});

test("a failed check is an error that Retry can run again", async () => {
  const { controller, updater } = setup();
  updater.checkError = new Error("net::ERR_INTERNET_DISCONNECTED\nheaders: {...}");
  const failed = await controller.check();
  assert.equal(failed.phase, "error");
  assert.equal(failed.message, "net::ERR_INTERNET_DISCONNECTED");
  updater.checkError = null;
  const retried = await controller.check();
  assert.equal(retried.phase, "ready");
  assert.equal(retried.message, undefined);
});

test("a failed download is an error and the next check starts clean", async () => {
  const { controller, updater } = setup();
  updater.downloadError = new Error("sha512 checksum mismatch");
  const failed = await controller.check();
  assert.equal(failed.phase, "error");
  assert.match(failed.message ?? "", /sha512/);
  updater.downloadError = null;
  assert.equal((await controller.check()).phase, "ready");
});

test("overlapping checks share one run", async () => {
  const { controller, updater } = setup();
  let open!: () => void;
  updater.downloadGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let checks = 0;
  const original = updater.checkForUpdates.bind(updater);
  updater.checkForUpdates = async () => {
    checks += 1;
    return original();
  };
  const first = controller.check();
  const second = controller.check();
  assert.equal(first, second);
  open();
  await first;
  assert.equal(checks, 1);
});

test("dev builds never touch the updater", async () => {
  const { controller, published } = setup({ packaged: false });
  const result = await controller.check();
  assert.equal(result.phase, "error");
  assert.match(result.message ?? "", /Release builds/);
  assert.equal(published.length, 0);
});

test("progress is throttled to about four updates a second and ends on the latest value", async () => {
  const { controller, updater, published, advance, progress } = setup();
  let open!: () => void;
  updater.downloadGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const run = controller.check();
  await new Promise((resolve) => setImmediate(resolve));
  const before = published.length; // checking, downloading 0%
  assert.equal(phases(published).at(-1), "downloading");

  // 50 events in one second, 20 ms apart.
  for (let i = 1; i <= 50; i += 1) {
    advance(20);
    progress(i);
  }
  const sent = published.length - before;
  assert.ok(sent >= 3 && sent <= 5, `expected about 4 sends in a second, got ${sent}`);
  advance(PROGRESS_INTERVAL_MS);
  assert.equal(published.at(-1)?.percent, 50, "the trailing send carries the newest value");
  assert.equal(published.at(-1)?.transferred, 50_000_000);
  assert.equal(published.at(-1)?.total, 100_000_000);
  assert.equal(published.at(-1)?.bytesPerSecond, 3_100_000);

  open();
  await run;
});

test("a finished download shows verifying at once, then ready", async () => {
  const { controller, updater, published, progress } = setup();
  let open!: () => void;
  updater.downloadGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const run = controller.check();
  await new Promise((resolve) => setImmediate(resolve));
  progress(40);
  progress(100); // inside the throttle window, still goes out immediately
  assert.equal(published.at(-1)?.phase, "verifying");
  assert.equal(published.at(-1)?.percent, 100);
  open();
  assert.equal((await run).phase, "ready");
  assert.deepEqual(phases(published).slice(-2), ["verifying", "ready"]);
});

test("late progress after the download is done is ignored", async () => {
  const { controller, published, progress } = setup();
  await controller.check();
  const count = published.length;
  progress(60);
  assert.equal(published.length, count);
});

test("a pending throttled send does not fire after the phase moved on", async () => {
  const { controller, updater, published, advance, progress } = setup();
  let open!: () => void;
  updater.downloadGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const run = controller.check();
  await new Promise((resolve) => setImmediate(resolve));
  advance(300);
  progress(10);
  advance(10);
  progress(20); // schedules a trailing send
  open();
  await run;
  const count = published.length;
  advance(1000);
  assert.equal(published.length, count);
  assert.equal(published.at(-1)?.phase, "ready");
});

test("snapshot carries progress for a window that opens mid-download", async () => {
  const { controller, updater, advance, progress } = setup();
  let open!: () => void;
  updater.downloadGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const run = controller.check();
  await new Promise((resolve) => setImmediate(resolve));
  advance(300);
  progress(25);
  const snap = controller.snapshot();
  assert.equal(snap.phase, "downloading");
  assert.equal(snap.version, "0.1.9");
  assert.equal(snap.percent, 25);
  assert.equal(snap.total, 100_000_000);
  open();
  await run;
});

test("install before the download is ready is refused", () => {
  const { controller, updater, calls, deferred } = setup();
  const result = controller.install();
  assert.equal(result.phase, "error");
  assert.equal(updater.quitCalls.length, 0);
  assert.deepEqual(calls, []);
  assert.equal(deferred.length, 0);
});

test("Restart to update arms the quit first, then calls quitAndInstall once", async () => {
  const { controller, updater, calls, deferred, published } = setup();
  await controller.check();
  const result = controller.install();
  assert.equal(result.phase, "restarting");
  assert.deepEqual(calls, ["prepare"]);
  assert.equal(published.at(-1)?.phase, "restarting", "status goes out before the app starts closing");
  assert.equal(updater.quitCalls.length, 0, "quitAndInstall waits for the next turn");
  deferred.shift()?.();
  // macOS ignores both arguments. They matter on Windows and Linux, where z8l should reopen.
  assert.deepEqual(updater.quitCalls, [[false, true]]);
  // A second click while restarting does nothing more.
  controller.install();
  assert.equal(deferred.length, 0);
  assert.equal(updater.quitCalls.length, 1);
});

test("check while an update is staged keeps it instead of downloading again", async () => {
  const { controller, updater } = setup();
  await controller.check();
  let checks = 0;
  updater.checkForUpdates = async () => {
    checks += 1;
    return null;
  };
  const again = await controller.check();
  assert.equal(again.phase, "ready");
  assert.equal(checks, 0);
});

test("quitAndInstall throwing returns to ready with the reason and undoes the quit", async () => {
  const { controller, updater, calls, deferred } = setup();
  await controller.check();
  updater.quitThrows = new Error("No update available, can't quit and install");
  controller.install();
  deferred.shift()?.();
  assert.deepEqual(calls, ["prepare", "failed"]);
  const snap = controller.snapshot();
  assert.equal(snap.phase, "ready");
  assert.match(snap.message ?? "", /No update available/);
  // And the button works again.
  updater.quitThrows = null;
  controller.install();
  assert.equal(controller.snapshot().message, undefined);
});

test("an updater error while restarting returns to ready", async () => {
  const { controller, updater, calls } = setup();
  await controller.check();
  controller.install();
  updater.emit("error", new Error("Squirrel couldn't verify the update"));
  assert.equal(controller.snapshot().phase, "ready");
  assert.deepEqual(calls, ["prepare", "failed"]);
});

test("if the app is still alive well after quitAndInstall, it says so", async () => {
  const { controller, calls, advance } = setup();
  await controller.check();
  controller.install();
  advance(RESTART_WATCHDOG_MS - 1);
  assert.equal(controller.snapshot().phase, "restarting");
  advance(2);
  const snap = controller.snapshot();
  assert.equal(snap.phase, "ready");
  assert.equal(snap.message, RESTART_STUCK_MESSAGE);
  assert.deepEqual(calls, ["prepare", "failed"]);
});

test("a focus check reports an available update and does not download it", async () => {
  const { controller, updater, published } = setup();
  let downloads = 0;
  const original = updater.downloadUpdate.bind(updater);
  updater.downloadUpdate = async () => {
    downloads += 1;
    return original();
  };
  const result = await controller.probe();
  assert.equal(result.phase, "available");
  assert.equal(result.version, "0.1.9");
  assert.equal(downloads, 0);
  assert.deepEqual(phases(published), ["available"]);
  assert.equal(controller.hasStagedUpdate(), false);
});

test("a focus check with nothing new reports current, and the next one inside the interval is quiet", async () => {
  const { controller, updater, published, advance } = setup();
  updater.available = null;
  let checks = 0;
  const original = updater.checkForUpdates.bind(updater);
  updater.checkForUpdates = async () => {
    checks += 1;
    return original();
  };
  assert.equal((await controller.probe()).phase, "current");
  assert.deepEqual(phases(published), ["current"]);
  await controller.probe();
  assert.equal(checks, 1);
  advance(FOCUS_PROBE_INTERVAL_MS);
  await controller.probe();
  assert.equal(checks, 2);
  assert.equal(published.length, 1, "a second 'up to date' does not broadcast again");
});

test("a focus check that cannot reach GitHub stays quiet", async () => {
  const { controller, updater, published } = setup();
  updater.checkError = new Error("net::ERR_INTERNET_DISCONNECTED");
  const result = await controller.probe();
  assert.equal(result.phase, "idle");
  assert.equal(result.message, undefined);
  assert.equal(published.length, 0);
});

test("a later focus check keeps an available update when GitHub cannot be reached", async () => {
  const { controller, updater, advance } = setup();
  await controller.probe();
  updater.checkError = new Error("offline");
  advance(FOCUS_PROBE_INTERVAL_MS);
  const result = await controller.probe();
  assert.equal(result.phase, "available");
  assert.equal(result.version, "0.1.9");
});

test("Update from an available release downloads and keeps the version on the first status", async () => {
  const { controller, published } = setup();
  await controller.probe();
  published.length = 0;
  const result = await controller.check();
  assert.deepEqual(phases(published), ["checking", "downloading", "ready"]);
  assert.equal(published[0]?.version, "0.1.9");
  assert.equal(result.phase, "ready");
});

test("a failed download keeps the new version so Retry can show", async () => {
  const { controller, updater } = setup();
  await controller.probe();
  updater.downloadError = new Error("sha512 checksum mismatch");
  const failed = await controller.check();
  assert.equal(failed.phase, "error");
  assert.equal(failed.version, "0.1.9");
  updater.downloadError = null;
  const again = await controller.check();
  assert.equal(again.phase, "ready");
  assert.equal(again.version, "0.1.9");
});

test("install before the download has started leaves the available update in place", async () => {
  const { controller, updater } = setup();
  await controller.probe();
  const result = controller.install();
  assert.equal(result.phase, "error");
  assert.equal(controller.snapshot().phase, "available");
  assert.equal(updater.quitCalls.length, 0);
});

test("Update clicked while a focus check is in flight still downloads", async () => {
  const { controller, updater } = setup();
  let checks = 0;
  let releaseProbe!: (value: { isUpdateAvailable: boolean; updateInfo: { version: string } }) => void;
  const original = updater.checkForUpdates.bind(updater);
  updater.checkForUpdates = () => {
    checks += 1;
    if (checks === 1) {
      return new Promise((resolve) => {
        releaseProbe = resolve;
      });
    }
    return original();
  };
  const probing = controller.probe();
  const updating = controller.check();
  releaseProbe({ isUpdateAvailable: true, updateInfo: { version: "0.1.9" } });
  assert.equal((await updating).phase, "ready");
  assert.equal((await probing).phase, "available");
  assert.equal(checks, 2);
});

test("a focus check does not disturb a staged update", async () => {
  const { controller, updater, published } = setup();
  await controller.check();
  const count = published.length;
  updater.available = null;
  let checks = 0;
  updater.checkForUpdates = async () => {
    checks += 1;
    return null;
  };
  await controller.probe();
  assert.equal(checks, 0);
  assert.equal(published.length, count);
  assert.equal(controller.snapshot().phase, "ready");
});

test("dev builds do not probe", async () => {
  const { controller, updater, published } = setup({ packaged: false });
  let checks = 0;
  updater.checkForUpdates = async () => {
    checks += 1;
    return null;
  };
  const result = await controller.probe();
  assert.equal(result.phase, "idle");
  assert.equal(checks, 0);
  assert.equal(published.length, 0);
});

test("updater errors outside a restart are left to the check or download that raised them", async () => {
  const { controller, updater, published } = setup();
  await controller.check();
  const count = published.length;
  updater.emit("error", new Error("late noise"));
  assert.equal(published.length, count);
  assert.equal(controller.snapshot().phase, "ready");
});
