import type { PresentedItem } from "./threadDisplay";

/** Rows built when a thread opens. More rows mount only when the reader scrolls to them. */
export const THREAD_OPEN_ROWS = 6;

export function presentedHasMessage(item: PresentedItem, messageID: string): boolean {
  if (item.kind === "message") return item.message.id === messageID;
  if (item.kind === "senderDigest") return item.messages.some((message) => message.id === messageID);
  if (item.kind === "branchCluster") return item.cluster.runs.some((run) => run.messageIDs.includes(messageID));
  return false;
}

/**
 * Rows to show on open.
 * A short thread shows every row.
 * Otherwise show the tail, unless the first unread row is older than that tail.
 */
export function threadOpenRange(length: number, targetIndex: number, cap = THREAD_OPEN_ROWS): { start: number; end: number } {
  if (length <= cap) return { start: 0, end: length };
  if (targetIndex < 0 || targetIndex >= length - cap) return { start: length - cap, end: length };
  return { start: targetIndex, end: targetIndex + cap };
}

/** Widen a window so one row is mounted. Index -1 leaves the window as it is. */
export function includeRow(range: { start: number; end: number }, index: number): { start: number; end: number } {
  if (index < 0) return range;
  return { start: Math.min(range.start, index), end: Math.max(range.end, index + 1) };
}
