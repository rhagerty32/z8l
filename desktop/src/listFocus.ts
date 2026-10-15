/** Where list focus should go after the rows or the selection change. */
export type ListFocusAction = "stay" | "focus-selected" | "focus-landing";

export function listFocusAction(input: {
  /** Keyboard focus is inside a list row that is still mounted. */
  activeInRow: boolean;
  /** That row is the selected conversation. */
  activeIsSelected: boolean;
  /** A list row held focus before this update. */
  hadRowFocus: boolean;
  /** A conversation left the visible list (archive, delete, mailbox change). */
  rowRemoved: boolean;
  /** Focus fell off onto the document, or the focused node was removed. */
  focusLost: boolean;
  /** The selected conversation still has a row. */
  hasSelectedRow: boolean;
}): ListFocusAction {
  if (input.activeInRow) {
    if (!input.hasSelectedRow || input.activeIsSelected) return "stay";
    return "focus-selected";
  }
  if (!input.focusLost) return "stay";
  if (!input.rowRemoved && !input.hadRowFocus) return "stay";
  return input.hasSelectedRow ? "focus-selected" : "focus-landing";
}

const FOCUS_VISIBLE = { preventScroll: true, focusVisible: true } as FocusOptions;

/** Put the keyboard on the first list row, or the empty-state action, with the focus ring. */
export function focusFirstMailboxRow() {
  const paint = () => {
    const row = document.querySelector<HTMLElement>(".list-pane .pin-cell, .list-pane .conv-row");
    const landing =
      row ??
      document.querySelector<HTMLElement>(
        ".list-pane .empty-connect, .list-pane .empty-state-actions button, .list-pane .empty-state-actions a",
      );
    if (!landing) return;
    landing.focus(FOCUS_VISIBLE);
    landing.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  window.requestAnimationFrame(paint);
}
