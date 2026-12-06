import { createRequire } from "node:module";
import { app } from "electron";
import type { AppUpdater } from "electron-updater";
import { broadcastToWindows } from "./ipcSend.js";

// electron-updater is CommonJS and exposes autoUpdater through a getter.
// A named ESM import throws inside the packaged app.
const require = createRequire(import.meta.url);
const { autoUpdater } = require("electron-updater") as { autoUpdater: AppUpdater };

export type UpdatePhase = "idle" | "checking" | "current" | "downloading" | "restarting" | "error";

export type UpdateStatus = {
  phase: UpdatePhase;
  version: string;
  current: string;
  packaged: boolean;
  percent?: number;
  message?: string;
};

let bound = false;
let busy = false;
let installing = false;
let pendingVersion = "";

function currentStatus(partial: Partial<UpdateStatus> & { phase: UpdatePhase }): UpdateStatus {
  return {
    version: pendingVersion || app.getVersion(),
    current: app.getVersion(),
    packaged: app.isPackaged,
    ...partial,
  };
}

function publish(status: UpdateStatus) {
  broadcastToWindows("z8l:update-status", status);
  return status;
}

export function bindAppUpdater() {
  if (bound) return;
  bound = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = console;
  autoUpdater.on("download-progress", (progress) => {
    publish(currentStatus({ phase: "downloading", version: pendingVersion || app.getVersion(), percent: progress.percent }));
  });
}

export function appUpdateInfo(): UpdateStatus {
  return currentStatus({ phase: "idle" });
}

/** Check GitHub Releases, download the zip for this Mac, then relaunch. Dev builds do not update. */
export async function checkAndInstallUpdate(): Promise<UpdateStatus> {
  bindAppUpdater();
  if (!app.isPackaged) {
    return currentStatus({
      phase: "error",
      message: "Release builds can update from GitHub",
    });
  }
  if (busy) return currentStatus({ phase: "checking" });
  busy = true;
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result?.isUpdateAvailable) {
      return currentStatus({ phase: "current", version: app.getVersion() });
    }
    pendingVersion = result.updateInfo.version;
    publish(currentStatus({ phase: "downloading", version: pendingVersion, percent: 0 }));
    await autoUpdater.downloadUpdate();
    const restarting = currentStatus({ phase: "restarting", version: pendingVersion });
    publish(restarting);
    installing = true;
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return restarting;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Couldn't check for updates.";
    return currentStatus({ phase: "error", message });
  } finally {
    if (!installing) busy = false;
  }
}
