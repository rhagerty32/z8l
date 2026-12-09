/** Keyboard and command-palette actions for the open composer. */

export const COMPOSER_COMMAND_EVENT = "z8l-composer-command";

export type ComposerCommand =
  | "open"
  | "minimize"
  | "discard"
  | "keep-draft"
  | "reveal-cc"
  | "reveal-bcc"
  | "send"
  | "attach"
  | "text-size"
  | "text-color"
  | "reply-mode"
  | "send-later"
  | "hubspot"
  | "bold"
  | "italic"
  | "underline"
  | "insert-link"
  | "toggle-review"
  | "send-reviewed"
  | "draft-reply";

export function requestComposerCommand(command: ComposerCommand) {
  window.dispatchEvent(new CustomEvent(COMPOSER_COMMAND_EVENT, { detail: command }));
}

/** The mail composer that should answer a shortcut or palette action. */
export function composerIsActive(root: HTMLElement | null): boolean {
  if (!root?.isConnected) return false;
  const active = document.activeElement;
  if (active instanceof Node && root.contains(active)) return true;
  if (active instanceof Element && active.closest(".composer-wrap")) return false;
  if (root.closest(".settings-overlay, .settings-modal, .settings-slash")) return false;
  const pane = root.closest(".thread-pane");
  if (pane?.classList.contains("is-inactive")) return false;
  const candidates = [...document.querySelectorAll<HTMLElement>(".composer-wrap")].filter((node) => {
    if (node.closest(".settings-overlay, .settings-modal, .settings-slash")) return false;
    return !node.closest(".thread-pane")?.classList.contains("is-inactive");
  });
  return candidates[0] === root;
}

/** After the composer closes, land on the message or list row it was opened from. */
export function focusComposerOrigin(origin?: HTMLElement | null) {
  const target =
    (origin?.isConnected ? origin : null) ??
    document.querySelector<HTMLElement>(".bubble.is-message-target") ??
    document.querySelector<HTMLElement>(".conv-row.is-selected, .pin-cell.is-selected") ??
    document.querySelector<HTMLElement>(".list-header-actions [aria-label='New message']") ??
    document.querySelector<HTMLElement>(".conv-row");
  target?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
}
