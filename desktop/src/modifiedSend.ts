/** What ⇧⌘↵ does after it sends. The default keeps the current review send. */

export type ModifiedSendAction =
  | "review"
  | "archive"
  | "unread"
  | "todo"
  | "mute"
  | "pin"
  | "done"
  | "next";

export type ModifiedSendFollowUp = Exclude<ModifiedSendAction, "review">;

export const MODIFIED_SEND_ACTIONS: { id: ModifiedSendAction; title: string; detail: string }[] = [
  {
    id: "review",
    title: "Send with review",
    detail: "Send a reviewer preview and schedule the real email.",
  },
  {
    id: "archive",
    title: "Send and archive",
    detail: "Archive the thread after the send.",
  },
  {
    id: "unread",
    title: "Send and mark unread",
    detail: "Leave the thread unread after the send.",
  },
  {
    id: "todo",
    title: "Send and add To do",
    detail: "Keep the thread on To do after the send.",
  },
  {
    id: "mute",
    title: "Send and mute",
    detail: "Mute notifications for the thread after the send.",
  },
  {
    id: "pin",
    title: "Send and pin",
    detail: "Pin the thread after the send.",
  },
  {
    id: "done",
    title: "Send and mark Done",
    detail: "Drop the thread from Waiting after the send.",
  },
  {
    id: "next",
    title: "Send and open the next unread",
    detail: "Open the next unread thread after the send. Stay here when none are unread.",
  },
];

const ACTION_IDS = new Set<string>(MODIFIED_SEND_ACTIONS.map((item) => item.id));

/** The next unread row after `currentId`, wrapping to the top. Null when none are unread. */
export function nextUnreadThreadId(
  listed: readonly { id: string; unread: boolean }[],
  currentId: string | null,
): string | null {
  if (listed.length === 0) return null;
  const start = currentId ? listed.findIndex((item) => item.id === currentId) : -1;
  const order = start < 0 ? listed : [...listed.slice(start + 1), ...listed.slice(0, start)];
  return order.find((item) => item.unread)?.id ?? null;
}

export function sanitizeModifiedSend(value: unknown): ModifiedSendAction {
  if (typeof value === "string" && ACTION_IDS.has(value)) return value as ModifiedSendAction;
  return "review";
}

export type ModifiedSendEffects = {
  archive: (id: string) => boolean;
  unarchive: (id: string) => void;
  markUnread: (id: string) => boolean;
  markRead: (id: string) => void;
  addTodo: (id: string) => boolean;
  removeTodo: (id: string) => void;
  mute: (id: string) => boolean;
  unmute: (id: string) => void;
  pin: (id: string) => boolean;
  unpin: (id: string) => void;
  markDone: (id: string) => boolean;
  clearDone: (id: string) => void;
  /** Returns the thread that was open before the move. */
  openNext: () => string | null;
  select: (id: string) => void;
};

/** Run the extra step. The returned function puts that step back. */
export function applyModifiedSend(
  action: ModifiedSendFollowUp,
  id: string,
  effects: ModifiedSendEffects,
): (() => void) | null {
  switch (action) {
    case "archive":
      if (!effects.archive(id)) return null;
      return () => effects.unarchive(id);
    case "unread":
      if (!effects.markUnread(id)) return null;
      return () => effects.markRead(id);
    case "todo":
      if (!effects.addTodo(id)) return null;
      return () => effects.removeTodo(id);
    case "mute":
      if (!effects.mute(id)) return null;
      return () => effects.unmute(id);
    case "pin":
      if (!effects.pin(id)) return null;
      return () => effects.unpin(id);
    case "done":
      if (!effects.markDone(id)) return null;
      return () => effects.clearDone(id);
    case "next": {
      const previous = effects.openNext();
      if (!previous) return null;
      return () => effects.select(previous);
    }
    default:
      return null;
  }
}
