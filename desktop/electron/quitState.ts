/**
 * Whether closing the last window should really close it.
 *
 * On macOS the red button only hides z8l, which keeps the process alive for the Dock. That is wrong
 * while the app is quitting, and it broke "Restart to update": Electron's autoUpdater.quitAndInstall
 * closes every window first and waits for them all to be gone. A window that hides instead of closing
 * means the install never starts and the app just vanishes.
 */
let quitting = false;
let armedForUpdate = false;

/** ⌘Q, the Dock's Quit, or logout began. There is no way back from this. */
export function markQuitting(): void {
  quitting = true;
}

/** "Restart to update" is about to close the windows. */
export function armUpdateQuit(): void {
  armedForUpdate = true;
}

/** The restart failed before quit began, so the windows go back to hiding. */
export function disarmUpdateQuit(): void {
  armedForUpdate = false;
}

export function isQuitting(): boolean {
  return quitting || armedForUpdate;
}

/** Tests only. */
export function resetQuitState(): void {
  quitting = false;
  armedForUpdate = false;
}

/** Same rule the main window's close handler follows. */
export function closeShouldHide(platform: string = process.platform): boolean {
  return platform === "darwin" && !isQuitting();
}
