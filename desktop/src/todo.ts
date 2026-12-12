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

/** Hide the backing label from sidebar Labels and row chips. */
export function sidebarUserLabels(labels: readonly GmailLabel[]): GmailLabel[] {
  return labels.filter((label) => !isTodoBackingLabel(label));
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

export function labelsForRowChips(labels: readonly GmailLabel[]): GmailLabel[] {
  return sidebarUserLabels(labels);
}