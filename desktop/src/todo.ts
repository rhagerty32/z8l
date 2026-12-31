import type { Conversation, GmailLabel, Nav } from "./types";
import type { LabelCounts, ThreadCount } from "./sidebarCounts";

/** Gmail user label that backs the To do smart list. */
export const TODO_GMAIL_LABEL_NAME = "z8l/To do";

/** Toast lifetime for “Removed from To do”. */
export const TODO_REMOVED_TOAST_MS = 6000;

export function isTodoBackingLabelName(name: string): boolean {
  return name.trim().toLowerCase() === TODO_GMAIL_LABEL_NAME.toLowerCase();
}

export function isTodoBackingLabel(label: Pick<GmailLabel, "name">): boolean {
  return isTodoBackingLabelName(label.name);
}

/**
 * Internal labels z8l manages itself under the z8l/ namespace: the To do
 * backing label plus the snooze/mute mirrors (z8l/Snoozed, z8l/Muted).
 * They are applied/removed by their own features, never by hand, so they
 * stay out of every label picker, sidebar list, and settings list.
 */
export function isSystemLabelName(name: string): boolean {
  return name.trim().toLowerCase().startsWith("z8l/");
}

export function isSystemLabel(label: Pick<GmailLabel, "name">): boolean {
  return isSystemLabelName(label.name);
}

/** User-facing labels only: hide z8l system labels from lists and pickers. */
export function sidebarUserLabels(labels: readonly GmailLabel[]): GmailLabel[] {
  return labels.filter((label) => !isSystemLabel(label));
}

/**
 * Labels the sidebar shows, honoring Gmail's label-list visibility:
 * labelHide never shows; labelShowIfUnread shows only with unread threads
 * (unknown counts show the label rather than hiding mail). Hidden labels
 * stay in pickers/search — this filter is sidebar-only. z8l/* internal
 * labels keep their existing behavior (never in the sidebar).
 */
export function sidebarVisibleLabels(
  labels: readonly GmailLabel[],
  counts?: Record<string, { threadsUnread: number; threadsTotal: number }> | null,
): GmailLabel[] {
  return sidebarUserLabels(labels).filter((label) => {
    if (label.labelListVisibility === "labelHide") return false;
    if (label.labelListVisibility === "labelShowIfUnread") {
      const unread = counts?.[label.id]?.threadsUnread;
      return unread === undefined || unread > 0;
    }
    return true;
  });
}

export function findTodoLabel(labels: readonly GmailLabel[]): GmailLabel | null {
  return labels.find((label) => isTodoBackingLabel(label)) ?? null;
}

export function resolveTodoLabelId(labels: readonly GmailLabel[]): string | null {
  return findTodoLabel(labels)?.id ?? null;
}

export function conversationHasTodo(conversation: Conversation, todoLabelId: string | null): boolean {
  if (!todoLabelId) return false;
  return (conversation.userLabelIDs ?? []).includes(todoLabelId);
}

/** A local edit removed these label ids. Drop them from a sync snapshot until Gmail confirms. */
export function applyHeldLabelRemoves(
  conversations: Conversation[],
  held: ReadonlyMap<string, ReadonlySet<string>>,
): Conversation[] {
  if (held.size === 0) return conversations;
  return conversations.map((conversation) => {
    const pending = held.get(conversation.id);
    if (!pending?.size) return conversation;
    const ids = conversation.userLabelIDs ?? [];
    const next = ids.filter((id) => !pending.has(id));
    if (next.length === ids.length) return conversation;
    return { ...conversation, userLabelIDs: next };
  });
}

export type TodoListContext = {
  todoLabelId: string | null;
  lingerId: string | null;
  selectedId: string | null;
};

/** Thread belongs in the To do smart list, including a linger row after reply. */
export function inTodoList(conversation: Conversation, ctx: TodoListContext): boolean {
  // A trashed/spammed thread keeps its Gmail label, but it is not a to-do.
  if (conversation.mailbox === "trash" || conversation.mailbox === "spam") return false;
  const { todoLabelId, lingerId, selectedId } = ctx;
  if (todoLabelId && conversationHasTodo(conversation, todoLabelId)) return true;
  return Boolean(lingerId && selectedId === lingerId && conversation.id === lingerId);
}

export function isTodoNav(nav: Nav): boolean {
  return nav.kind === "todo";
}

export function todoRemoteCount(counts: LabelCounts | null | undefined, todoLabelId: string | null): number | null {
  if (!counts || !todoLabelId) return null;
  const row: ThreadCount | undefined = counts[todoLabelId];
  return row ? row.threadsTotal : null;
}

export type TodoOpenContext = TodoListContext & {
  /** Gmail's threadsTotal for the backing label, or null before counts arrive. */
  remote: number | null;
  isSnoozed: (id: string) => boolean;
};

/**
 * Open to-dos for both the sidebar row and the thread pill, so the two
 * badges can never disagree. Gmail's total covers threads this window has
 * not downloaded, minus the trashed/spammed/snoozed ones the list hides
 * that this window knows about. But that total lags an optimistic toggle
 * (the label write lands before the next counts refresh), so the threads
 * visibly in the list are a floor: a just-marked to-do counts even while
 * Gmail's total still describes the mailbox before the mark.
 */
export function todoOpenCount(conversations: readonly Conversation[], ctx: TodoOpenContext): number {
  let visible = 0;
  let excluded = 0;
  let linger = 0;
  for (const c of conversations) {
    const snoozed = ctx.isSnoozed(c.id);
    if (inTodoList(c, ctx) && !snoozed) {
      visible += 1;
      if (!conversationHasTodo(c, ctx.todoLabelId)) linger += 1;
    } else if (
      conversationHasTodo(c, ctx.todoLabelId) &&
      (c.mailbox === "trash" || c.mailbox === "spam" || snoozed)
    ) {
      excluded += 1;
    }
  }
  if (ctx.remote === null) return visible;
  // A linger row (label just removed on reply) shows in the list but is no
  // longer in Gmail's total, so it adds on top of the remote-derived count.
  return Math.max(visible, Math.max(0, ctx.remote - excluded) + linger);
}

export function labelsForRowChips(labels: readonly GmailLabel[]): GmailLabel[] {
  // Gmail's message-list visibility: "hide" labels stay off message rows.
  return sidebarUserLabels(labels).filter((label) => label.messageListVisibility !== "hide");
}