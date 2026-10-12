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
