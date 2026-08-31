import { BrowserWindow, type WebContents } from "electron";

function canReceive(wc: WebContents): boolean {
  if (wc.isDestroyed()) return false;
  try {
    const frame = wc.mainFrame;
    if (!frame || frame.isDestroyed()) return false;
  } catch {
    return false;
  }
  return true;
}

/** IPC to a renderer. No-ops during HMR/reload/close when the frame is already gone. */
export function sendToWebContents(wc: WebContents, channel: string, ...args: unknown[]): void {
  if (!canReceive(wc)) return;
  try {
    wc.send(channel, ...args);
  } catch {
    /* Render frame disposed mid-send */
  }
}

export function broadcastToWindows(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    sendToWebContents(win.webContents, channel, ...args);
  }
}
