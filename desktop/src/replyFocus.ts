/** Reply-field focus. Opening a thread must not drop the caret in the composer.
 * A mouse click on a button with no shortcut should. */

const OPEN_MS = 500;

let openedAt = 0;
let armed = false;

export function noteThreadOpened(now = Date.now()) {
  openedAt = now;
  armed = false;
}

export function threadJustOpened(now = Date.now()) {
  return openedAt > 0 && now - openedAt < OPEN_MS;
}

/** The next focus on the reply field was asked for (a shortcut, or a button click). */
export function allowReplyFieldFocus() {
  armed = true;
}

export function replyFocusShouldStick(input: {
  dock: "reply" | "new";
  fromPointer: boolean;
  fromTab: boolean;
  now?: number;
}): boolean {
  if (input.dock !== "reply") return true;
  if (input.fromPointer || input.fromTab || armed) return true;
  return !threadJustOpened(input.now ?? Date.now());
}

/** True when this click should put the caret in the reply field. */
export function shouldFocusReplyOnButtonClick(
  button: { disabled: boolean; shortcutId: string | null; popup: string | null; ignored: boolean },
  hasHotkey: (id: string) => boolean,
): boolean {
  if (button.disabled || button.ignored) return false;
  if (button.popup) return false;
  if (button.shortcutId && hasHotkey(button.shortcutId)) return false;
  return true;
}
