import assert from "node:assert/strict";
import dgram from "node:dgram";
import test from "node:test";
import {
  createTailscalePresence,
  describeBindError,
  describeStatusError,
  openTailscaleApp,
  parseStatusOutput,
  readTailscaleStatus,
  statusFailureKind,
  statusSpawnEnv,
  StatusReadError,
  type ExecFn,
  TAILSCALE_DOWNLOAD_URL,
  isTailscaleIPv4,
  type TailscaleDeps,
  type TailscaleSnapshot,
} from "./tailscale.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, label: string, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(5);
  }
  assert.fail(`timed out waiting for: ${label}`);
}

/** A free UDP port on this machine, so tests never touch the real presence port. */
async function freePort(): Promise<number> {
  const probe = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => probe.bind(0, resolve));
  const { port } = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function occupy(port: number): Promise<dgram.Socket> {
  const blocker = dgram.createSocket("udp4");
  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.bind(port, resolve);
  });
  return blocker;
}

function closeSocket(socket: dgram.Socket) {
  return new Promise<void>((resolve) => socket.close(() => resolve()));
}

const SELF_IP = "100.100.1.1";
const PEER_IP = "100.100.1.2";

function statusJson(state = "Running", selfIp = SELF_IP): string {
  return JSON.stringify({
    BackendState: state,
    CurrentTailnet: { Name: "example.ts.net" },
    Self: { HostName: "ryans-mac", UserID: 1, TailscaleIPs: [selfIp] },
    User: { "1": { LoginName: "ryan@example.com", DisplayName: "Ryan" }, "2": { LoginName: "sam@example.com", DisplayName: "Sam" } },
    Peer: { a: { HostName: "sams-mac", UserID: 2, Online: true, TailscaleIPs: [PEER_IP] } },
  });
}

type Harness = {
  presence: ReturnType<typeof createTailscalePresence>;
  latest: () => TailscaleSnapshot;
  sockets: dgram.Socket[];
  statusCalls: () => number;
  setStatus: (next: () => Promise<string>) => void;
  setNetwork: (value: string) => void;
};

function harness(port: number, overrides: TailscaleDeps = {}): Harness {
  let snapshot: TailscaleSnapshot | null = null;
  const sockets: dgram.Socket[] = [];
  let calls = 0;
  let status: () => Promise<string> = async () => statusJson();
  let network = "en0=192.168.1.5";
  const presence = createTailscalePresence(
    { onChange: (next) => (snapshot = next) },
    {
      port,
      findCli: async () => "/fake/tailscale",
      runStatus: async () => {
        calls += 1;
        return status();
      },
      createSocket: () => {
        const socket = dgram.createSocket("udp4");
        sockets.push(socket);
        return socket;
      },
      networkFingerprint: () => network,
      statusEveryMs: 20,
      statusFailingEveryMs: 60,
      networkWatchEveryMs: 10,
      rebindMinMs: 15,
      rebindMaxMs: 60,
      ...overrides,
    },
  );
  return {
    presence,
    latest: () => snapshot ?? presence.snapshot(),
    sockets,
    statusCalls: () => calls,
    setStatus: (next) => (status = next),
    setNetwork: (value) => (network = value),
  };
}

test("isTailscaleIPv4 accepts only the 100.64.0.0/10 range", () => {
  assert.equal(isTailscaleIPv4("100.63.255.255"), false);
  assert.equal(isTailscaleIPv4("100.64.0.0"), true);
  assert.equal(isTailscaleIPv4("100.127.255.255"), true);
  assert.equal(isTailscaleIPv4("100.128.0.1"), false);
  assert.equal(isTailscaleIPv4("192.168.1.1"), false);
  assert.equal(isTailscaleIPv4("not an ip"), false);
});

test("port in use: reports the real reason, then listens once the port is freed, with no restart", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().connected, "status read");
    await waitFor(() => h.latest().help.includes("Another app"), "EADDRINUSE help");
    assert.equal(h.latest().listening, false);
    assert.match(h.latest().help, /Quit the other copy/);
    // Still retrying while the port is blocked.
    await waitFor(() => h.sockets.length >= 3, "several retries");
    assert.equal(h.latest().listening, false);

    await closeSocket(blocker);
    await waitFor(() => h.latest().listening, "rebind after port freed");
    assert.match(h.latest().help, /^Connected\./);
  } finally {
    h.presence.stop();
    try {
      blocker.close();
    } catch {
      /* already closed */
    }
  }
});

test("rebind backoff grows and is capped", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const times: number[] = [];
  const h = harness(port, {
    rebindMinMs: 20,
    rebindMaxMs: 80,
    createSocket: () => {
      times.push(Date.now());
      return dgram.createSocket("udp4");
    },
  });
  try {
    h.presence.start();
    await waitFor(() => times.length >= 6, "six bind attempts", 5000);
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    assert.ok(gaps[1]! >= gaps[0]! - 5, `gaps should not shrink: ${gaps.join(",")}`);
    assert.ok(gaps[2]! >= 35, `third gap should be about 80ms: ${gaps.join(",")}`);
    // Cap is 80 ms (plus scheduling slack), never doubling past it.
    assert.ok(Math.max(...gaps.slice(2)) < 200, `backoff stayed capped: ${gaps.join(",")}`);
  } finally {
    h.presence.stop();
    await closeSocket(blocker);
  }
});

test("a socket error after binding drops the socket and rebinds on its own", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "initial listen");
    const first = h.sockets[0]!;
    first.emit("error", Object.assign(new Error("network went away"), { code: "ENETDOWN" }));
    assert.equal(h.latest().listening, false);
    assert.match(h.latest().help, /network was not ready/);
    await waitFor(() => h.latest().listening, "rebound after error");
    assert.ok(h.sockets.length >= 2);
  } finally {
    h.presence.stop();
  }
});

test("restart() (wake from sleep) rebinds immediately", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "initial listen");
    const count = h.sockets.length;
    const calls = h.statusCalls();
    h.presence.restart();
    await waitFor(() => h.sockets.length === count + 1, "new socket");
    await waitFor(() => h.latest().listening, "listening again");
    await waitFor(() => h.statusCalls() > calls, "status rechecked");
  } finally {
    h.presence.stop();
  }
});

test("a network change rebinds the listener and rechecks Tailscale", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 60_000, statusFailingEveryMs: 60_000 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening && h.latest().connected, "initial listen");
    const count = h.sockets.length;
    const calls = h.statusCalls();
    await sleep(50);
    assert.equal(h.sockets.length, count, "no change, no rebind");
    h.setNetwork("en0=10.0.0.9");
    await waitFor(() => h.sockets.length === count + 1, "rebound after network change");
    await waitFor(() => h.statusCalls() > calls, "status rechecked after network change");
    await waitFor(() => h.latest().listening, "listening after network change");
  } finally {
    h.presence.stop();
  }
});

test("Tailscale address change rebinds the listener", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening && h.latest().self?.ip === SELF_IP, "initial listen");
    const count = h.sockets.length;
    h.setStatus(async () => statusJson("Running", "100.100.9.9"));
    await waitFor(() => h.latest().self?.ip === "100.100.9.9", "new address read");
    await waitFor(() => h.sockets.length > count, "rebound after address change");
    await waitFor(() => h.latest().listening, "listening again");
  } finally {
    h.presence.stop();
  }
});

test("coming back to Running after Stopped rebinds the listener", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.setStatus(async () => statusJson("Stopped"));
    h.presence.start();
    await waitFor(() => h.latest().backendState === "Stopped", "stopped read");
    const count = h.sockets.length;
    h.setStatus(async () => statusJson("Running"));
    await waitFor(() => h.latest().connected, "running read");
    await waitFor(() => h.sockets.length > count, "rebound after Running");
    await waitFor(() => h.latest().listening, "listening again");
  } finally {
    h.presence.stop();
  }
});

test("one failed status check keeps peers; two in a row reset and show the real error; success recovers", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 15, statusFailingEveryMs: 25 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().peers.length === 1 && h.latest().connected, "first good read");

    let failures = 0;
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => (release = resolve));
    h.setStatus(async () => {
      failures += 1;
      if (failures === 1) throw Object.assign(new Error("timed out"), { killed: true });
      await gate;
      throw Object.assign(new Error("timed out"), { killed: true });
    });
    await waitFor(() => failures === 1, "first failure");
    await sleep(5);
    assert.equal(h.latest().peers.length, 1, "peers survive a single failure");
    assert.equal(h.latest().connected, true);

    await waitFor(() => failures === 2, "second failure begins");
    release!();
    await waitFor(() => h.latest().peers.length === 0, "reset after two failures");
    assert.equal(h.latest().connected, false);
    assert.match(h.latest().help, /could not read Tailscale's status/);
    assert.match(h.latest().help, /did not answer within 4 seconds/);
    assert.doesNotMatch(h.latest().help, /not running/);

    h.setStatus(async () => statusJson());
    await waitFor(() => h.latest().connected && h.latest().peers.length === 1, "recovered");
    assert.match(h.latest().help, /^Connected\./);
  } finally {
    h.presence.stop();
  }
});

test("while the status check keeps failing it is retried at the slower pace", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 10, statusFailingEveryMs: 120 });
  try {
    h.setStatus(async () => {
      throw new Error("boom");
    });
    h.presence.start();
    await waitFor(() => h.statusCalls() >= 2, "two failures");
    const calls = h.statusCalls();
    await sleep(80);
    assert.equal(h.statusCalls(), calls, "no fast polling once failing");
    await waitFor(() => h.statusCalls() > calls, "slow retry still happens", 1000);
  } finally {
    h.presence.stop();
  }
});

test("a CLI that was missing is looked up again, not remembered as missing", async () => {
  const port = await freePort();
  let installed = false;
  const h = harness(port, {
    findCli: async () => (installed ? "/fake/tailscale" : null),
    statusEveryMs: 15,
    statusFailingEveryMs: 25,
  });
  try {
    h.presence.start();
    await waitFor(() => h.latest().help.startsWith("Install Tailscale"), "not found");
    installed = true;
    await waitFor(() => h.latest().cliFound && h.latest().connected, "found after install");
  } finally {
    h.presence.stop();
  }
});

test("stop() cancels pending rebinds and closes the socket", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.sockets.length >= 2, "a retry happened");
    h.presence.stop();
    const count = h.sockets.length;
    await sleep(120);
    assert.equal(h.sockets.length, count, "no rebinds after stop");
    assert.equal(h.latest().listening, false);
  } finally {
    h.presence.stop();
    await closeSocket(blocker);
  }
});

test("a throwing socket factory is retried, not fatal", async () => {
  const port = await freePort();
  let attempts = 0;
  const h = harness(port, {
    createSocket: () => {
      attempts += 1;
      if (attempts < 3) throw Object.assign(new Error("no sockets"), { code: "EMFILE" });
      return dgram.createSocket("udp4");
    },
  });
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "listening after factory recovers");
    assert.equal(attempts, 3);
  } finally {
    h.presence.stop();
  }
});

test("a late error from a socket we already dropped is swallowed", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "listening");
    const old = h.sockets[0]!;
    h.presence.restart();
    await waitFor(() => h.sockets.length >= 2 && h.latest().listening, "restarted");
    assert.doesNotThrow(() => old.emit("error", new Error("late")));
    assert.equal(h.latest().listening, true, "the new socket is unaffected");
  } finally {
    h.presence.stop();
  }
});

test("error text for bind and status failures", () => {
  assert.match(describeBindError("EADDRINUSE"), /second copy of z8l/);
  assert.match(describeBindError("EACCES"), /firewall/);
  assert.match(describeBindError("EWEIRD"), /\(EWEIRD\)/);
  assert.match(describeBindError(""), /could not listen/);
  assert.match(describeStatusError(Object.assign(new Error("x"), { killed: true })), /did not answer/);
  assert.match(describeStatusError(Object.assign(new Error("x"), { code: "ENOENT" })), /could not run/);
  assert.match(describeStatusError(new SyntaxError("bad json")), /could not read/);
  assert.match(describeStatusError(Object.assign(new Error("x"), { stderr: "failed to connect to local tailscaled\nmore" })), /^Tailscale said: failed to connect to local tailscaled$/);
  assert.equal(describeStatusError(new Error("x")), "Tailscale's status check failed.");
});

// ---- Bug (b): "listening" must never be reported while Tailscale is off ----

test("listening is false while Tailscale is off, even though the socket is bound", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.setStatus(async () => statusJson("Stopped"));
    h.presence.start();
    await waitFor(() => h.latest().backendState === "Stopped", "stopped read");
    await waitFor(() => h.sockets.length >= 1, "socket exists");
    // Prove the socket really is bound, so the false below comes from the Tailscale gate and not from a failed bind.
    await sleep(60);
    assert.doesNotThrow(() => h.sockets[0]!.address());
    assert.equal(h.latest().connected, false);
    assert.equal(h.latest().listening, false);
    assert.equal(h.latest().listenError, null);

    h.setStatus(async () => statusJson("Running"));
    await waitFor(() => h.latest().connected && h.latest().listening, "listening once Tailscale is running");
  } finally {
    h.presence.stop();
  }
});

test("listening drops to false when Tailscale is turned off while z8l is open, and returns when it is back on", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "listening");
    h.setStatus(async () => statusJson("Stopped"));
    await waitFor(() => h.latest().backendState === "Stopped", "stopped");
    assert.equal(h.latest().listening, false);
    h.setStatus(async () => statusJson("Running"));
    await waitFor(() => h.latest().listening, "listening again");
  } finally {
    h.presence.stop();
  }
});

test("listening is false when Tailscale is running but has no address, signed out, or the status check fails", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 15, statusFailingEveryMs: 25 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "listening");
    for (const state of ["NeedsLogin", "NeedsMachineAuth", "Starting"]) {
      h.setStatus(async () => statusJson(state));
      await waitFor(() => h.latest().backendState === state, state);
      assert.equal(h.latest().listening, false, `${state} must not read as listening`);
    }
    h.setStatus(async () => JSON.stringify({ BackendState: "Running", Self: { HostName: "h", UserID: 1, TailscaleIPs: [] }, User: {} }));
    await waitFor(() => h.latest().backendState === "Running" && !h.latest().self, "running without an address");
    assert.equal(h.latest().connected, false);
    assert.equal(h.latest().listening, false);

    h.setStatus(async () => {
      throw Object.assign(new Error("x"), { killed: true });
    });
    await waitFor(() => h.latest().backendState === "unknown", "status check failing");
    assert.equal(h.latest().listening, false);
  } finally {
    h.presence.stop();
  }
});

test("listening is false when the Tailscale CLI is not installed", async () => {
  const port = await freePort();
  const h = harness(port, { findCli: async () => null });
  try {
    h.presence.start();
    await waitFor(() => h.latest().checked, "first check done");
    await sleep(60);
    assert.equal(h.latest().cliFound, false);
    assert.equal(h.latest().listening, false);
  } finally {
    h.presence.stop();
  }
});

// ---- Bug (a): once the teammate connection fails it keeps retrying with no restart ----

test("teammate connection keeps retrying across a long outage and recovers without a restart", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port, { rebindMinMs: 5, rebindMaxMs: 20 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().connected, "Tailscale connected");
    await waitFor(() => h.latest().listenError === "EADDRINUSE", "listenError captured");
    assert.equal(h.latest().listening, false);
    // Far more attempts than the doubling phase, so the capped steady-state retry is what keeps going.
    await waitFor(() => h.sockets.length >= 12, "twelve attempts", 5000);
    assert.equal(h.latest().listening, false);
    assert.equal(h.latest().listenError, "EADDRINUSE");

    await closeSocket(blocker);
    await waitFor(() => h.latest().listening, "recovered after the port came free");
    assert.equal(h.latest().listenError, null);
  } finally {
    h.presence.stop();
    try {
      blocker.close();
    } catch {
      /* closed */
    }
  }
});

test("retry keeps going while Tailscale is off, and listening only turns true once both are ready", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port, { rebindMinMs: 5, rebindMaxMs: 20 });
  try {
    h.setStatus(async () => statusJson("Stopped"));
    h.presence.start();
    await waitFor(() => h.latest().backendState === "Stopped", "stopped");
    await waitFor(() => h.sockets.length >= 5, "retries during the Tailscale outage");
    await closeSocket(blocker);
    await sleep(80);
    assert.equal(h.latest().listening, false, "port is free but Tailscale is still off");
    h.setStatus(async () => statusJson("Running"));
    await waitFor(() => h.latest().listening, "listening once Tailscale is on");
  } finally {
    h.presence.stop();
    try {
      blocker.close();
    } catch {
      /* closed */
    }
  }
});

test("restart() ('Try again') while the port is still blocked fails cleanly and keeps retrying, then succeeds when freed", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port, { rebindMinMs: 5, rebindMaxMs: 20 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().listenError === "EADDRINUSE", "blocked");
    h.presence.restart();
    await waitFor(() => h.latest().listenError === "EADDRINUSE", "still blocked after Try again");
    assert.equal(h.latest().listening, false);
    await closeSocket(blocker);
    h.presence.restart();
    await waitFor(() => h.latest().listening, "Try again works once the port is free");
  } finally {
    h.presence.stop();
    try {
      blocker.close();
    } catch {
      /* closed */
    }
  }
});

// ---- Snapshot fields the card reads ----

test("snapshot says whether the first check finished and remembers when Tailscale was last connected", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    assert.equal(h.latest().checked, false);
    assert.equal(h.latest().lastConnectedAt, null);
    h.presence.start();
    await waitFor(() => h.latest().checked && h.latest().connected, "checked and connected");
    const at = h.latest().lastConnectedAt;
    assert.ok(typeof at === "number" && at > 0);
    h.setStatus(async () => statusJson("Starting"));
    await waitFor(() => h.latest().backendState === "Starting", "starting");
    assert.equal(h.latest().connected, false);
    assert.ok((h.latest().lastConnectedAt ?? 0) >= at!, "last connected time survives the outage");
  } finally {
    h.presence.stop();
  }
});

test("statusError says why the check failed: timeout, exec or parse; it clears on success", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 10, statusFailingEveryMs: 15 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().connected, "connected");
    assert.equal(h.latest().statusError, null);
    const cases: Array<[unknown, string]> = [
      [Object.assign(new Error("t"), { killed: true }), "timeout"],
      [Object.assign(new Error("e"), { code: 1, stderr: "failed to connect to local tailscaled" }), "exec"],
      [new SyntaxError("bad json"), "parse"],
    ];
    for (const [err, kind] of cases) {
      h.setStatus(async () => {
        throw err;
      });
      await waitFor(() => h.latest().statusError === kind, `statusError ${kind}`);
      assert.equal(h.latest().backendState === "unknown" || h.latest().connected, true);
    }
    h.setStatus(async () => "this is not json");
    await waitFor(() => h.latest().statusError === "parse", "real junk output is a parse failure");
    h.setStatus(async () => statusJson());
    await waitFor(() => h.latest().statusError === null && h.latest().connected, "cleared on success");
  } finally {
    h.presence.stop();
  }
});

test("openTailscaleApp launches the app on macOS and falls back to the download page", async () => {
  const opened: string[] = [];
  const ran: string[][] = [];
  const openExternal = (url: string) => void opened.push(url);

  assert.equal(
    await openTailscaleApp({ platform: "darwin", run: async (file, args) => void ran.push([file, ...args]), openExternal }),
    "opened",
  );
  assert.deepEqual(ran, [["open", "-a", "Tailscale"]]);
  assert.deepEqual(opened, []);

  assert.equal(
    await openTailscaleApp({
      platform: "darwin",
      run: async () => {
        throw new Error("Unable to find application named 'Tailscale'");
      },
      openExternal,
    }),
    "download",
  );
  assert.deepEqual(opened, [TAILSCALE_DOWNLOAD_URL]);

  opened.length = 0;
  assert.equal(await openTailscaleApp({ platform: "linux", run: async () => assert.fail("must not run on linux"), openExternal }), "download");
  assert.deepEqual(opened, [TAILSCALE_DOWNLOAD_URL]);
});

const GUI_MESSAGE = "The Tailscale GUI failed to start: Cannot run Tailscale GUI. Another instance is already running.\n\n";

/** Behaves like the real macOS app binary: with no TERM it acts as the menu bar app, prints the GUI error and exits 0. */
function fakeMacBinary(json = statusJson()): { exec: ExecFn; calls: Array<{ args: string[]; term: string | undefined; timeout: number }> } {
  const calls: Array<{ args: string[]; term: string | undefined; timeout: number }> = [];
  const exec: ExecFn = async (_file, args, options) => {
    calls.push({ args, term: options.env.TERM, timeout: options.timeout });
    return { stdout: options.env.TERM ? json : GUI_MESSAGE };
  };
  return { exec, calls };
}

test("statusSpawnEnv adds TERM when missing and keeps a real one", () => {
  assert.equal(statusSpawnEnv({ PATH: "/usr/bin" }).TERM, "xterm-256color");
  assert.equal(statusSpawnEnv({ PATH: "/usr/bin", TERM: "" }).TERM, "xterm-256color");
  assert.equal(statusSpawnEnv({ TERM: "screen" }).TERM, "screen");
  assert.equal(statusSpawnEnv({ PATH: "/usr/bin" }).PATH, "/usr/bin");
});

test("Finder-launched app (no TERM) now reads status from the Mac app binary", async () => {
  const bin = fakeMacBinary();
  const out = await readTailscaleStatus("/Applications/Tailscale.app/Contents/MacOS/Tailscale", bin.exec, statusSpawnEnv({ PATH: "/usr/bin:/bin", HOME: "/Users/x" }));
  assert.equal((parseStatusOutput(out) as { BackendState: string }).BackendState, "Running");
  assert.deepEqual(bin.calls.map((c) => [c.args.join(" "), c.term]), [["status --json", "xterm-256color"]]);
});

test("without TERM the Mac app binary's GUI answer is a precise 'gui' error, retried once", async () => {
  const bin = fakeMacBinary();
  await assert.rejects(
    () => readTailscaleStatus("/x/Tailscale", bin.exec, { PATH: "/usr/bin" }),
    (err: unknown) => err instanceof StatusReadError && err.kind === "gui" && statusFailureKind(err) === "gui",
  );
  assert.equal(bin.calls.length, 2);
  assert.match(describeStatusError(new StatusReadError("gui", "x")), /menu bar app/);
});

test("parseStatusOutput: plain JSON, warnings around JSON, BOM, GUI message, daemon down, junk", () => {
  const good = statusJson();
  assert.equal((parseStatusOutput(good) as { BackendState: string }).BackendState, "Running");
  assert.equal((parseStatusOutput(`\uFEFF${good}\n`) as { BackendState: string }).BackendState, "Running");
  assert.equal((parseStatusOutput(`# Health check:\n#  - warning\n${good}\nwarning: update available\n`) as { BackendState: string }).BackendState, "Running");
  assert.throws(() => parseStatusOutput(GUI_MESSAGE), (e: unknown) => e instanceof StatusReadError && e.kind === "gui");
  assert.throws(
    () => parseStatusOutput("failed to connect to local tailscaled; it doesn't appear to be running"),
    (e: unknown) => e instanceof StatusReadError && e.kind === "daemon",
  );
  assert.throws(() => parseStatusOutput("hello"), SyntaxError);
  assert.throws(() => parseStatusOutput(""), SyntaxError);
});

test("readTailscaleStatus: timeout is retried once with a longer timeout; success on retry wins", async () => {
  const timeouts: number[] = [];
  const exec: ExecFn = async (_f, _a, o) => {
    timeouts.push(o.timeout);
    if (timeouts.length === 1) throw Object.assign(new Error("timed out"), { killed: true });
    return { stdout: statusJson() };
  };
  const out = await readTailscaleStatus("/x/tailscale", exec, { TERM: "xterm" });
  assert.equal((parseStatusOutput(out) as { BackendState: string }).BackendState, "Running");
  assert.equal(timeouts.length, 2);
  assert.ok(timeouts[1]! > timeouts[0]!);
});

test("readTailscaleStatus: two timeouts is a timeout; a missing binary is not retried; daemon stderr is a daemon error", async () => {
  let n = 0;
  await assert.rejects(
    () =>
      readTailscaleStatus("/x/tailscale", async () => {
        n += 1;
        throw Object.assign(new Error("t"), { killed: true });
      }),
    (e: unknown) => statusFailureKind(e) === "timeout",
  );
  assert.equal(n, 2);

  n = 0;
  await assert.rejects(
    () =>
      readTailscaleStatus("/gone/tailscale", async () => {
        n += 1;
        throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
      }),
    (e: unknown) => statusFailureKind(e) === "exec",
  );
  assert.equal(n, 1);

  await assert.rejects(
    () =>
      readTailscaleStatus("/x/tailscale", async () => {
        throw Object.assign(new Error("exit 1"), { code: 1, stderr: "failed to connect to local tailscaled; it doesn't appear to be running\n" });
      }),
    (e: unknown) => statusFailureKind(e) === "daemon",
  );
});

test("Homebrew and standalone CLIs (lowercase tailscale, plain JSON) read fine with or without TERM", async () => {
  const exec: ExecFn = async () => ({ stdout: statusJson("Stopped") });
  for (const cli of ["/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "tailscale"]) {
    const out = await readTailscaleStatus(cli, exec, { PATH: "/usr/bin" });
    assert.equal((parseStatusOutput(out) as { BackendState: string }).BackendState, "Stopped");
  }
});

test("a gui or daemon failure shows its kind, then teammates resume on their own once status works", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 10, statusFailingEveryMs: 15 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().connected && h.latest().listening, "listening");
    for (const kind of ["gui", "daemon"] as const) {
      h.setStatus(async () => {
        throw new StatusReadError(kind, "x");
      });
      await waitFor(() => h.latest().statusError === kind && !h.latest().listening, `${kind} reported, teammates paused`);
      h.setStatus(async () => statusJson());
      await waitFor(() => h.latest().statusError === null && h.latest().connected && h.latest().listening, `resumed after ${kind}`);
    }
  } finally {
    h.presence.stop();
  }
});
