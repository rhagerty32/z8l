import { app, BrowserWindow } from "electron";

/** Bring z8l forward after a browser OAuth callback. */
export function focusAppAfterAuth(): void {
  try {
    if (process.platform === "darwin") app.show();
    const wins = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
    for (const win of wins) {
      if (win.isMinimized()) win.restore();
      win.show();
    }
    const target = wins.find((win) => win.isFocused()) ?? wins[0];
    target?.focus();
    if (process.platform === "darwin") app.focus({ steal: true });
  } catch {
    // Test stubs expose a partial Electron window.
  }
}
