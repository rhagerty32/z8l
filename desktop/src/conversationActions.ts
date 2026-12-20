import { isTypingTarget } from "./shortcuts.ts";
import { closeThreadPicker, openThreadPicker, type ThreadPickerKind } from "./threadPicker.ts";

const HEADER_MORE = "[data-thread-action='more']";

export type ConversationActionsAnchorKind = "focused-row" | "header" | "selected-row";

export type ConversationActionsChoice = ConversationActionsAnchorKind | "none";

type PinFocus = {
  closest(selector: string): { getAttribute(name: string): string | null } | null;
} | null;

/** Focused list row’s conversation, otherwise the selected thread. Shared by Archive, Pin, Mute, Delete, Spam, Mark as read, and Mark as unread. */
export function pinTargetConversationId(selectedId?: string | null, active: PinFocus = null): string | null {
  const focusedId = active?.closest(".conv-row, .pin-cell")?.getAttribute("data-conversation-id") ?? null;
  if (focusedId) return focusedId;
  return selectedId || null;
}

/** Where "." and the command palette should anchor ConversationActionsMenu. */
export function chooseConversationActionsAnchor(input: {
  focusedRow: boolean;
  focusInThread: boolean;
  typing: boolean;
  listRowVisible: boolean;
  headerAvailable: boolean;
  hasSelection: boolean;
}): ConversationActionsChoice {
  if (input.focusedRow) return "focused-row";
  const preferHeader =
    input.headerAvailable && (!input.listRowVisible || (input.focusInThread && !input.typing));
  if (preferHeader) return "header";
  if (input.listRowVisible && input.hasSelection) return "selected-row";
  if (input.headerAvailable && input.hasSelection) return "header";
  return "none";
}

export type ConversationActionsAnchor = {
  kind: "row" | "header";
  id: string;
  anchor: HTMLElement;
};

function usable(el: HTMLElement | null | undefined): HTMLElement | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  return el;
}

/** Selected conversation’s list row, when the list is on screen. */
export function visibleListRow(id: string): HTMLElement | null {
  return usable(
    document.querySelector<HTMLElement>(
      `.conv-row[data-conversation-id="${CSS.escape(id)}"], .pin-cell[data-conversation-id="${CSS.escape(id)}"]`,
    ),
  );
}

/** Thread-header More for the focused pane, otherwise the selected thread. */
export function threadHeaderMore(selectedId?: string | null, active: Element | null = document.activeElement): HTMLElement | null {
  if (active instanceof Element) {
    const focused = usable(active.closest(".thread-pane")?.querySelector<HTMLElement>(HEADER_MORE) ?? null);
    if (focused) return focused;
  }
  if (selectedId) {
    const pane = document.querySelector<HTMLElement>(`.thread-pane[data-pane-id="${CSS.escape(selectedId)}"]`);
    const selected = usable(pane?.querySelector<HTMLElement>(HEADER_MORE) ?? null);
    if (selected) return selected;
  }
  return (
    usable(document.querySelector<HTMLElement>(`.thread-pane:not(.is-inactive) ${HEADER_MORE}`)) ??
    usable(document.querySelector<HTMLElement>(`#shell-thread-actions ${HEADER_MORE}`)) ??
    usable(document.querySelector<HTMLElement>(`#shell-pop-actions ${HEADER_MORE}`))
  );
}

export function headerMenuPoint(anchor: HTMLElement): { x: number; y: number } {
  const rect = anchor.getBoundingClientRect();
  return { x: Math.round(rect.right), y: Math.round(rect.bottom + 4) };
}

/** Focused list row, otherwise the thread-header More or the selected row. */
export function conversationActionsAnchor(selectedId?: string | null): ConversationActionsAnchor | null {
  const active = document.activeElement;
  const focused = active instanceof HTMLElement ? active.closest<HTMLElement>(".conv-row, .pin-cell") : null;
  const focusedId = focused?.getAttribute("data-conversation-id") ?? null;
  const header = threadHeaderMore(selectedId, active);
  const row = selectedId ? visibleListRow(selectedId) : null;
  const focusInThread = active instanceof Element && Boolean(active.closest(".thread-pane"));
  const choice = chooseConversationActionsAnchor({
    focusedRow: Boolean(focused && focusedId),
    focusInThread,
    typing: isTypingTarget(active),
    listRowVisible: Boolean(row),
    headerAvailable: Boolean(header),
    hasSelection: Boolean(selectedId || header),
  });

  if (choice === "focused-row" && focused && focusedId) {
    return { kind: "row", id: focusedId, anchor: focused };
  }
  if (choice === "header" && header) {
    const id = header.closest("[data-pane-id]")?.getAttribute("data-pane-id") ?? selectedId;
    if (id) return { kind: "header", id, anchor: header };
  }
  if (choice === "selected-row" && row && selectedId) {
    return { kind: "row", id: selectedId, anchor: row };
  }
  if (header && selectedId) return { kind: "header", id: selectedId, anchor: header };
  return null;
}

/** Name of the Label row. L opens the label picker for this action. */
export const LABEL_MENU_LABEL = "Label";

export type ConversationMenuSeed = {
  submenu?: string | null;
};

type ListOpener = (id: string, row: HTMLElement, seed?: ConversationMenuSeed) => void;
type HeaderOpener = (anchor: HTMLElement, seed?: ConversationMenuSeed) => void;

let listOpener: ListOpener | null = null;
const headerOpeners = new Map<string, HeaderOpener>();

export function registerListConversationMenu(opener: ListOpener | null) {
  listOpener = opener;
}

export function registerHeaderConversationMenu(id: string, opener: HeaderOpener | null) {
  if (opener) headerOpeners.set(id, opener);
  else headerOpeners.delete(id);
}

function pickerBlocked(): boolean {
  return Boolean(document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker]"));
}

/** Open a thread action picker on the focused row, or the selected thread. */
export function requestOpenThreadPicker(kind: ThreadPickerKind, selectedId?: string | null): boolean {
  if (typeof document === "undefined") return false;
  if (pickerBlocked()) return false;
  const target = conversationActionsAnchor(selectedId);
  if (!target) return false;
  return openThreadPicker(kind, target.id, target.anchor);
}

/** Open the label picker for the focused row, or the selected thread. */
export function requestOpenLabel(selectedId?: string | null): boolean {
  return requestOpenThreadPicker("label", selectedId);
}

/** Open the remind picker for the focused row, or the selected thread. */
export function requestOpenRemind(selectedId?: string | null): boolean {
  return requestOpenThreadPicker("snooze", selectedId);
}

/** Open the move picker for the focused row, or the selected thread. */
export function requestOpenMove(selectedId?: string | null): boolean {
  return requestOpenThreadPicker("move", selectedId);
}

export function requestCloseThreadPicker() {
  closeThreadPicker(true);
}

export const THREAD_COMMAND = "z8l-thread-command";

export type ThreadCommand = "rename" | "reset-title" | "toggle-files" | "grok" | "muse" | "slack" | "linear" | "ticktick";

/** Reading-pane actions that live on the thread header, not the mailbox. */
export function requestThreadCommand(command: ThreadCommand) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(THREAD_COMMAND, { detail: command }));
}

/** Open ConversationActionsMenu for the focused row, or the selected thread. */
export function requestOpenConversationActions(selectedId?: string | null): boolean {
  if (typeof document === "undefined") return false;
  if (document.querySelector("[data-z8l-menu]")) return false;
  const target = conversationActionsAnchor(selectedId);
  if (!target) return false;
  if (target.kind === "header") {
    const open = headerOpeners.get(target.id);
    if (!open) return false;
    open(target.anchor);
    return true;
  }
  if (!listOpener) return false;
  listOpener(target.id, target.anchor);
  return true;
}
