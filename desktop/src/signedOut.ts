/**
 * Signed out: the desktop app is running and nobody is signed in with Google. The window shows the
 * signed-out screen instead of the mail shell. `electron` is false until main's first snapshot arrives,
 * so nothing flashes while the app starts, and UI preview (a login-free design shell) never counts.
 */
export function isSignedOut(state: { electron: boolean; google: unknown; uiPreview: boolean }): boolean {
  return state.electron && !state.google && !state.uiPreview;
}

/**
 * The window shows mail only for a signed-in Google account (UI preview seeds its own sample mailbox
 * and marks it with `google` too). Nobody signed in: an empty mailbox and the signed-out screen.
 */
export function showsMail(snapshot: { google: unknown }): boolean {
  return Boolean(snapshot.google);
}
