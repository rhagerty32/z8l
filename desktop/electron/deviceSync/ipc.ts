import type { IpcMain } from "electron";
import type { DeviceSyncService } from "./service.js";

/** Settings › Devices IPC. Status changes broadcast on z8l:device-sync-status. */
export function registerDeviceSyncIpc(ipcMain: IpcMain, service: DeviceSyncService): void {
  ipcMain.handle("z8l:device-sync-status", () => service.status());
  ipcMain.handle("z8l:device-sync-add-phone", () => service.addPhone());
  ipcMain.handle("z8l:device-sync-cancel-pairing", () => service.cancelPairing());
  ipcMain.handle("z8l:device-sync-unpair", (_event, deviceId: unknown) =>
    service.unpair(typeof deviceId === "string" ? deviceId : ""),
  );
}
