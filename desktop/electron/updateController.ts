/**
 * The update state machine. It owns every phase the Settings › General › Updates row can show and knows nothing
 * about Electron, so node --test can drive it with a fake updater and a fake clock.
 *
 *   idle -> checking -> current
 *                    -> downloading -> verifying -> ready -> restarting
 *                    -> error (Retry goes back to checking)
 *   idle -> available   (a focus check found an update and stopped before the download)
 *         available -> checking -> downloading -> …
 *
 * macOS facts this relies on (electron-updater 6, MacUpdater):
 *  - downloadUpdate() resolves only after Squirrel.Mac has fetched and staged the zip, so `verifying`
 *    (progress at 100%, signature check by Squirrel) ends exactly when `ready` begins.
 *  - quitAndInstall() takes no arguments on macOS. isSilent and isForceRunAfter only matter on
 *    Windows and Linux. The relaunch comes from Squirrel, and autoRunAppAfterInstall (true) keeps it on.
 *  - With autoInstallOnAppQuit on, Squirrel already has the update staged, so a normal quit installs it.
 */

export type UpdatePhase =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "downloading"
  | "verifying"
  | "ready"
  | "restarting"
  | "error";

export type UpdateStatus = {
  phase: UpdatePhase;
  /** The version being fetched or installed, otherwise the installed one. */
  version: string;
  current: string;
  packaged: boolean;
  /** 0 to 100. */
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  message?: string;
};

export type DownloadProgress = {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
};

type Listener = (...args: any[]) => void;

/** The slice of electron-updater's AppUpdater this controller uses. */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  autoRunAppAfterInstall: boolean;
  allowPrerelease: boolean;
  logger: unknown;
  on(event: string, listener: Listener): unknown;
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean; updateInfo: { version: string } } | null | undefined>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateHost {
  currentVersion(): string;
  packaged(): boolean;
  publish(status: UpdateStatus): void;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Runs right before quitAndInstall: let windows close for real and take the custom bundle icon off. */
  prepareToQuit(): void;
  /** The restart did not happen. Undo prepareToQuit. */
  restartFailed(): void;
  /** Runs quitAndInstall after the current turn, so the status broadcast goes out first. */
  defer(fn: () => void): void;
}

/** About four updates a second. Fast enough to feel live, slow enough not to flood IPC. */
export const PROGRESS_INTERVAL_MS = 250;
/**
 * A refocus inside this window does not ask GitHub again. Long enough to survive an alt-tab,
 * short enough that coming back later still notices a new release.
 */
export const FOCUS_PROBE_INTERVAL_MS = 60_000;
/** If z8l is still running this long after quitAndInstall, say so instead of sitting on "Restarting". */
export const RESTART_WATCHDOG_MS = 20_000;

export const RESTART_STUCK_MESSAGE = "z8l didn't restart. Try again, or quit z8l and open it again to finish the update.";

function errorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  // electron-updater errors can run to a screenful of HTTP headers. Keep the first line.
  const line = raw.split("\n")[0]?.trim() ?? "";
  return line.length > 0 ? (line.length > 160 ? `${line.slice(0, 157)}…` : line) : fallback;
}

export class UpdateController {
  private phase: UpdatePhase = "idle";
  private version = "";
  private progress: Partial<DownloadProgress> = {};
  private message: string | undefined;
  private run: Promise<UpdateStatus> | null = null;
  private runKind: "check" | "probe" | null = null;
  private bound = false;
  private lastProbeAt = Number.NEGATIVE_INFINITY;

  private lastPublishAt = Number.NEGATIVE_INFINITY;
  private trailing: unknown = null;
  private watchdog: unknown = null;

  constructor(
    private readonly updater: UpdaterLike,
    private readonly host: UpdateHost,
  ) {}

  /** Safe to call more than once. */
  bind(): void {
    if (this.bound) return;
    this.bound = true;
    this.updater.autoDownload = false;
    // On macOS this is what lets a normal quit install a downloaded update.
    this.updater.autoInstallOnAppQuit = true;
    this.updater.autoRunAppAfterInstall = true;
    this.updater.allowPrerelease = false;
    this.updater.logger = console;
    this.updater.on("download-progress", (p: DownloadProgress) => this.onProgress(p));
    this.updater.on("error", (error: unknown) => this.onUpdaterError(error));
  }

  snapshot(): UpdateStatus {
    const downloading = this.phase === "downloading" || this.phase === "verifying";
    return {
      phase: this.phase,
      version: this.version || this.host.currentVersion(),
      current: this.host.currentVersion(),
      packaged: this.host.packaged(),
      ...(downloading || this.phase === "ready" || this.phase === "restarting" ? this.progressFields() : {}),
      ...(this.message ? { message: this.message } : {}),
    };
  }

  /** True once a downloaded update waits for a restart or a normal quit. */
  hasStagedUpdate(): boolean {
    return this.phase === "ready" || this.phase === "restarting";
  }

  /** Check, download and stop at `ready`. One download at a time. A second caller shares the first one's result. */
  check(): Promise<UpdateStatus> {
    this.bind();
    if (!this.host.packaged()) {
      return Promise.resolve({ ...this.snapshot(), phase: "error", message: "Release builds can update from GitHub" });
    }
    if (this.phase === "ready" || this.phase === "restarting") return Promise.resolve(this.snapshot());
    if (this.run && this.runKind === "check") return this.run;
    if (this.run && this.runKind === "probe") return this.run.then(() => this.check());
    return this.startCheck();
  }

  /**
   * Look for a release and stop. An available update becomes `available` and waits for `check()` to download it.
   * A network error leaves the phase that is already showing. No release clears `available`.
   * Safe to call on every window focus: a second call inside `FOCUS_PROBE_INTERVAL_MS` does nothing.
   */
  probe(): Promise<UpdateStatus> {
    this.bind();
    if (!this.host.packaged()) return Promise.resolve(this.snapshot());
    if (this.isBusy() || this.run) return Promise.resolve(this.snapshot());
    if (this.host.now() - this.lastProbeAt < FOCUS_PROBE_INTERVAL_MS) return Promise.resolve(this.snapshot());
    this.lastProbeAt = this.host.now();
    this.runKind = "probe";
    this.run = this.runProbe().finally(() => {
      this.run = null;
      this.runKind = null;
    });
    return this.run;
  }

  /** "Restart to update". Only valid once the download is ready. */
  install(): UpdateStatus {
    this.bind();
    if (this.phase === "restarting") return this.snapshot();
    if (this.phase !== "ready") {
      return { ...this.snapshot(), phase: "error", message: "The update isn't ready to install yet." };
    }
    this.message = undefined;
    this.enter("restarting");
    this.host.prepareToQuit();
    this.watchdog = this.host.setTimer(() => this.onRestartStuck(), RESTART_WATCHDOG_MS);
    this.host.defer(() => {
      try {
        // Arguments only matter off macOS. On macOS Squirrel relaunches the app by itself.
        this.updater.quitAndInstall(false, true);
      } catch (error) {
        this.failRestart(errorMessage(error, "Couldn't restart to update."));
      }
    });
    return this.snapshot();
  }

  private progressFields(): Partial<UpdateStatus> {
    const { percent, transferred, total, bytesPerSecond } = this.progress;
    return {
      ...(percent !== undefined ? { percent } : {}),
      ...(transferred !== undefined ? { transferred } : {}),
      ...(total !== undefined ? { total } : {}),
      ...(bytesPerSecond !== undefined ? { bytesPerSecond } : {}),
    };
  }

  private isBusy(): boolean {
    return (
      this.phase === "checking" ||
      this.phase === "downloading" ||
      this.phase === "verifying" ||
      this.phase === "ready" ||
      this.phase === "restarting"
    );
  }

  private startCheck(): Promise<UpdateStatus> {
    this.runKind = "check";
    this.run = this.runCheck().finally(() => {
      this.run = null;
      this.runKind = null;
    });
    return this.run;
  }

  /** Ask GitHub if a release is waiting. Never downloads. A failure stays on the phase already showing. */
  private async runProbe(): Promise<UpdateStatus> {
    try {
      const result = await this.updater.checkForUpdates();
      if (this.isBusy()) return this.snapshot();
      if (!result?.isUpdateAvailable) {
        const dirty = this.phase !== "current" || Boolean(this.message) || this.version !== "";
        this.version = "";
        this.message = undefined;
        this.progress = {};
        if (dirty) this.enter("current");
        return this.snapshot();
      }
      const version = result.updateInfo.version;
      const dirty = this.phase !== "available" || this.version !== version || Boolean(this.message);
      this.version = version;
      this.message = undefined;
      this.progress = {};
      if (dirty) this.enter("available");
      return this.snapshot();
    } catch {
      return this.snapshot();
    }
  }

  private async runCheck(): Promise<UpdateStatus> {
    this.message = undefined;
    this.progress = {};
    const keepVersion =
      (this.phase === "available" || this.phase === "error") &&
      this.version !== "" &&
      this.version !== this.host.currentVersion();
    if (!keepVersion) this.version = "";
    this.enter("checking");
    try {
      const result = await this.updater.checkForUpdates();
      if (!result?.isUpdateAvailable) {
        this.version = "";
        this.enter("current");
        return this.snapshot();
      }
      this.version = result.updateInfo.version;
      this.progress = { percent: 0 };
      this.enter("downloading");
      await this.updater.downloadUpdate();
      this.progress = { ...this.progress, percent: 100 };
      this.enter("ready");
      return this.snapshot();
    } catch (error) {
      this.message = errorMessage(error, "Couldn't check for updates.");
      this.enter("error");
      return this.snapshot();
    }
  }

  private onProgress(p: DownloadProgress): void {
    if (this.phase !== "downloading") return;
    this.progress = {
      percent: Math.max(0, Math.min(100, Number.isFinite(p.percent) ? p.percent : 0)),
      transferred: p.transferred,
      total: p.total,
      bytesPerSecond: p.bytesPerSecond,
    };
    if (this.progress.percent !== undefined && this.progress.percent >= 100) {
      // The bytes are in. Squirrel still checks the signature before the update can install.
      this.enter("verifying");
      return;
    }
    const elapsed = this.host.now() - this.lastPublishAt;
    if (elapsed >= PROGRESS_INTERVAL_MS) {
      this.publishNow();
    } else if (this.trailing === null) {
      // Leading edge already went out. One trailing send keeps the bar from stalling short of the latest value.
      this.trailing = this.host.setTimer(() => {
        this.trailing = null;
        if (this.phase === "downloading") this.publishNow();
      }, PROGRESS_INTERVAL_MS - elapsed);
    }
  }

  private onUpdaterError(error: unknown): void {
    // During a download or check the promise rejection reports it. Here only a failed restart matters.
    if (this.phase === "restarting") this.failRestart(errorMessage(error, "Couldn't restart to update."));
  }

  private onRestartStuck(): void {
    this.watchdog = null;
    if (this.phase === "restarting") this.failRestart(RESTART_STUCK_MESSAGE);
  }

  /** Back to `ready` with a note, so the same button can try again. */
  private failRestart(message: string): void {
    this.clearWatchdog();
    this.host.restartFailed();
    this.message = message;
    this.enter("ready");
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) this.host.clearTimer(this.watchdog);
    this.watchdog = null;
  }

  private clearTrailing(): void {
    if (this.trailing !== null) this.host.clearTimer(this.trailing);
    this.trailing = null;
  }

  private publishNow(): void {
    this.clearTrailing();
    this.lastPublishAt = this.host.now();
    this.host.publish(this.snapshot());
  }

  /** Phase changes always go out at once. */
  private enter(phase: UpdatePhase): void {
    this.phase = phase;
    if (phase !== "restarting") this.clearWatchdog();
    this.publishNow();
  }
}
