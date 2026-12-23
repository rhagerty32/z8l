/**
 * A finished send names the thread it landed in.
 * Follow that thread when it is the one on screen, or when the one on screen is gone.
 * Leave a different open email, and a new message the user already started, alone.
 */
export function followSyncFocus(input: {
  focusId: string | null;
  openId: string | null;
  readingClosed: boolean;
  composing: boolean;
  openStillPresent: boolean;
  /** Settings/contact/spaces surface open: a background send must not close or navigate under it. */
  modalOpen?: boolean;
}): boolean {
  if (!input.focusId || input.composing || input.modalOpen) return false;
  if (input.readingClosed || !input.openId || !input.openStillPresent) return true;
  return input.openId === input.focusId;
}

/**
 * A mailbox sync may move the list cursor. It must not replace the email on screen.
 * The cursor moves only when the reading pane is closed, or when that email is gone.
 */
export function selectedIdAfterSync(input: {
  openId: string | null;
  readingClosed: boolean;
  stillPresent: boolean;
  listedPick: string | null;
  /** Settings or another modal is open: keep the thread that was on screen. */
  modalOpen?: boolean;
}): string | null {
  if (input.openId && input.stillPresent && (input.modalOpen || !input.readingClosed)) return input.openId;
  return input.listedPick;
}
