import type { Mailbox } from "./types.ts";
import type { ShortcutId } from "./shortcuts.ts";

/**
 * Hover actions: up to two custom icon buttons plus the conversation •••,
 * shown left to right in one pill over a list row's top corner. One pref:
 * the left and right custom slots, which side of the row the pill sits on,
 * and whether ••• is first or last in the pill.
 */
export type RowQuickAction = "none" | "archive" | "read" | "remind" | "pin" | "mute" | "spam" | "trash" | "pop" | "todo";
export type RowQuickSide = "left" | "right";
export type RowQuickMorePosition = "start" | "end";
export type RowQuickSlot = "left" | "right";

export type RowQuickSlots = {
  left: RowQuickAction;
  right: RowQuickAction;
  side: RowQuickSide;
  more: RowQuickMorePosition;
};

export const DEFAULT_ROW_QUICK: RowQuickSlots = { left: "archive", right: "todo", side: "right", more: "end" };

/** Order matches the conversation menu, so the picker reads like the right-click menu. */
export const ROW_QUICK_ACTIONS: { id: RowQuickAction; title: string; detail: string }[] = [
  { id: "archive", title: "Archive", detail: "In Archive, moves the thread back to the inbox." },
  { id: "read", title: "Read / unread", detail: "Marks read when unread, unread when read." },
  { id: "todo", title: "To do", detail: "Marks the thread To do, or removes it from To do." },
  { id: "remind", title: "Remind me later", detail: "Opens the remind picker at the button." },
  { id: "pin", title: "Pin / unpin", detail: "Keeps the thread at the top of the list." },
  { id: "mute", title: "Mute / unmute", detail: "Stops notifications for this thread." },
  { id: "spam", title: "Move to spam", detail: "In Spam, this becomes Not spam." },
  { id: "trash", title: "Delete", detail: "Moves the thread to Trash. Undo with ⌘Z." },
  { id: "pop", title: "Pop out", detail: "Opens the thread in its own window." },
  { id: "none", title: "Nothing", detail: "Leaves this slot empty." },
];

const IDS = new Set(ROW_QUICK_ACTIONS.map((item) => item.id));

/**
 * Unknown ids fall back per slot; a duplicate right slot becomes none.
 * Legacy prefs stored the stacked gutter as { top, bottom } — top becomes
 * the cluster's left action and bottom its right action, so the order a
 * user already chose survives the move to a left-to-right pill.
 */
export function sanitizeRowQuick(raw: unknown): RowQuickSlots {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const pick = (v: unknown, fallback: RowQuickAction): RowQuickAction =>
    typeof v === "string" && IDS.has(v as RowQuickAction) ? (v as RowQuickAction) : fallback;
  const left = pick(value.left ?? value.top, DEFAULT_ROW_QUICK.left);
  let right = pick(value.right ?? value.bottom, DEFAULT_ROW_QUICK.right);
  if (right !== "none" && right === left) right = "none";
  return {
    left,
    right,
    side: value.side === "left" || value.side === "right" ? value.side : DEFAULT_ROW_QUICK.side,
    more: value.more === "start" || value.more === "end" ? value.more : DEFAULT_ROW_QUICK.more,
  };
}

/** Picking the other slot's action swaps the two slots instead of showing the same button twice. */
export function assignRowQuick(current: RowQuickSlots, slot: RowQuickSlot, action: RowQuickAction): RowQuickSlots {
  const other: RowQuickSlot = slot === "left" ? "right" : "left";
  if (action !== "none" && current[other] === action) return { ...current, [slot]: action, [other]: current[slot] };
  return { ...current, [slot]: action };
}

export type QuickIcon =
  | "archive" | "primary" | "mailOpen" | "unread" | "snooze" | "pin" | "bell" | "bellOff" | "spam" | "trash" | "popOut" | "todoList";

/** What a slot means for one thread: label, keymap binding, icon and why it can't run. No React, so it is testable. */
export type QuickMeta = {
  label: string;
  icon: QuickIcon;
  /** The keymap entry this action shares; the tooltip shows its live binding. */
  binding?: ShortcutId;
  /** Why this slot can't act here. */
  disabled?: boolean;
  tone?: "danger";
  /** Toggle that is currently on (pinned, muted). */
  on?: boolean;
  /** Which shared thread action runs. */
  run: "archive" | "markRead" | "markUnread" | "remind" | "pin" | "mute" | "spam" | "trash" | "pop" | "todo" | "none";
};

export type QuickThread = { mailbox: Mailbox; unread: boolean; pinned: boolean; muted: boolean };

function boxName(box: Mailbox): string {
  return box[0].toUpperCase() + box.slice(1);
}

/** The same mailbox rules as the right-click menu (ConversationActionsMenu) and the keyboard handlers in App. */
export function quickMeta(action: RowQuickAction, t: QuickThread): QuickMeta | null {
  const box = t.mailbox;
  switch (action) {
    case "none":
      return null;
    case "archive":
      if (box === "archive") return { label: "Move to Inbox", icon: "primary", binding: "archive", run: "archive" };
      if (box === "inbox" || box === "sent") return { label: "Archive", icon: "archive", binding: "archive", run: "archive" };
      return { label: `Can\u2019t archive from ${boxName(box)}`, icon: "archive", disabled: true, run: "none" };
    case "read":
      return t.unread
        ? { label: "Mark as read", icon: "mailOpen", binding: "markRead", run: "markRead" }
        : { label: "Mark as unread", icon: "unread", binding: "markUnread", run: "markUnread" };
    case "remind":
      if (box === "trash" || box === "spam") return { label: `Can\u2019t remind from ${boxName(box)}`, icon: "snooze", disabled: true, run: "none" };
      return { label: "Remind me later", icon: "snooze", binding: "remindLater", run: "remind" };
    case "pin":
      return { label: t.pinned ? "Unpin" : "Pin", icon: "pin", binding: "togglePin", on: t.pinned || undefined, run: "pin" };
    case "mute":
      return t.muted
        ? { label: "Unmute notifications", icon: "bell", binding: "toggleMute", on: true, run: "mute" }
        : { label: "Mute notifications", icon: "bellOff", binding: "toggleMute", run: "mute" };
    case "spam":
      if (box === "spam") return { label: "Not spam", icon: "spam", binding: "spam", run: "spam" };
      if (box === "trash") return { label: "Can\u2019t mark spam from Trash", icon: "spam", disabled: true, run: "none" };
      return { label: "Move to spam", icon: "spam", binding: "spam", tone: "danger", run: "spam" };
    case "trash":
      return { label: box === "trash" ? "Delete forever" : "Delete", icon: "trash", binding: "trash", tone: "danger", run: "trash" };
    case "pop":
      return { label: "Pop out", icon: "popOut", binding: "popThread", run: "pop" };
    case "todo":
      return { label: "Mark To do", icon: "todoList", binding: "toggleTodo", run: "todo" };
  }
}

/** Label and on-state for To do depend on the thread’s label id. */
export function quickTodoMeta(todoOn: boolean): QuickMeta {
  return todoOn
    ? { label: "Remove from To do", icon: "todoList", binding: "toggleTodo", on: true, run: "todo" }
    : { label: "Mark To do", icon: "todoList", binding: "toggleTodo", run: "todo" };
}
