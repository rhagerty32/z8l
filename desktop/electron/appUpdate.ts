import { createRequire } from "node:module";
import { app } from "electron";
import type { AppUpdater } from "electron-updater";
import { keepBundleIconOnQuit, releaseBundleIconForUpdate, restoreBundleIconAfterFailedUpdate } from "./appIcon.js";
import { broadcastToWindows } from "./ipcSend.js";
import { armUpdateQuit, disarmUpdateQuit } from "./quitState.js";
import { UpdateController, type UpdateStatus, type UpdaterLike } from "./updateController.js";

export type { UpdatePhase, UpdateStatus } from "./updateController.js";

// electron-updater is CommonJS and exposes autoUpdater through a getter.
// A named ESM import throws inside the packaged app.
const require = createRequire(import.meta.url);
const { autoUpdater } = require("electron-updater") as { autoUpdater: AppUpdater };

const controller = new UpdateController(autoUpdater as unknown as UpdaterLike, {
  currentVersion: () => app.getVersion(),
  packaged: () => app.isPackaged,
  publish: (status) => broadcastToWindows("z8l:update-status", status),
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  prepareToQuit: () => {
    // Electron's quitAndInstall closes every window first. The red button only hides the app, so
    // tell it this close is a real quit, or the install never starts.
    armUpdateQuit();
    releaseBundleIconForUpdate();
  },
  restartFailed: () => {
    disarmUpdateQuit();
    restoreBundleIconAfterFailedUpdate();
  },
  defer: (fn) => {
    setImmediate(fn);
  },
});

export function bindAppUpdater() {
  controller.bind();
}

export function appUpdateInfo(): UpdateStatus {
  return controller.snapshot();
}

/** Check GitHub Releases and download the zip for this Mac. It stops at "ready". Dev builds do not update. */
export function checkAndDownloadUpdate(): Promise<UpdateStatus> {
  return controller.check();
}

/** Look for a release without downloading it. The window calls this when it comes to the front. */
export function probeForUpdate(): Promise<UpdateStatus> {
  return controller.probe();
}

/** "Restart to update": quit, let Squirrel swap the app, and open the new version. */
export function installDownloadedUpdate(): UpdateStatus {
  return controller.install();
}

/**
 * A normal quit installs a downloaded update. Take the custom bundle icon off first so the swap sees a
 * plain bundle. With no update waiting, make sure the pick is still on the bundle and macOS has re-read it,
 * so the Dock shows it once z8l is gone.
 */
export function prepareQuitWithStagedUpdate(): void {
  const staged = controller.hasStagedUpdate();
  if (staged) releaseBundleIconForUpdate();
  keepBundleIconOnQuit({ stagedUpdate: staged });
}
