export type ImportantSortRow = {
  id?: string;
  pinnedAt: string | null;
  unread: boolean;
  important?: boolean;
  lastMessageAt: string;
  inboxTab?: string | null;
  mailbox?: string;
};

/** True when this list should use the Primary importance sort. */
export function usesImportantInboxSort(nav: { kind: string; tab?: string; bucket?: string }): boolean {
  if (nav.kind === "tab" && nav.tab === "primary") return true;
  if (nav.kind === "z8l" && nav.bucket === "imbox") return true;
  return false;
}

function unreadImportant(row: ImportantSortRow): boolean {
  return row.unread && Boolean(row.important);
}

export function importantInboxBefore<T extends ImportantSortRow>(
  a: T,
  b: T,
  timeOf: (row: T) => number,
): boolean {
  const aPinned = Boolean(a.pinnedAt);
  const bPinned = Boolean(b.pinnedAt);
  if (aPinned !== bPinned) return aPinned;
  const aBoost = unreadImportant(a);
  const bBoost = unreadImportant(b);
  if (aBoost !== bBoost) return aBoost;
  const at = timeOf(a);
  const bt = timeOf(b);
  if (at !== bt) return at > bt;
  return (a.id ?? "").localeCompare(b.id ?? "") < 0;
}

export function compareImportantInbox<T extends ImportantSortRow>(
  a: T,
  b: T,
  timeOf: (row: T) => number,
): number {
  if (importantInboxBefore(a, b, timeOf)) return -1;
  if (importantInboxBefore(b, a, timeOf)) return 1;
  return 0;
}

export function shouldBannerImportant(conversation: {
  important?: boolean;
  inboxTab?: string | null;
  mailbox?: string;
}): boolean {
  if (!conversation.important) return false;
  return conversation.mailbox === undefined || conversation.mailbox === "inbox";
}
