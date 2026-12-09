/**
 * The Unread list is `is:unread -in:spam -in:trash`.
 * Gmail's UNREAD label also counts spam and trash, so the badge subtracts those.
 */

export function mailboxInAccountUnread(mailbox: string): boolean {
  return mailbox !== "spam" && mailbox !== "trash";
}

export function normalizeAccountUnread(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function countOf(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/** `threadsUnread` on UNREAD, minus spam and trash. */
export function accountUnreadThreads(counts: { unread: number; spam: number; trash: number }): number {
  return Math.max(0, countOf(counts.unread) - countOf(counts.spam) - countOf(counts.trash));
}

/** One thread's unread flag changed and it stayed in the same mailbox. */
export function accountUnreadShift(mailbox: string, wasUnread: boolean, nowUnread: boolean): number {
  const before = wasUnread && mailboxInAccountUnread(mailbox) ? 1 : 0;
  const after = nowUnread && mailboxInAccountUnread(mailbox) ? 1 : 0;
  return after - before;
}

/** An unread thread moved between mailboxes. A read thread is not in the total. */
export function accountUnreadMove(fromMailbox: string, toMailbox: string, unread: boolean): number {
  if (!unread) return 0;
  const before = mailboxInAccountUnread(fromMailbox) ? 1 : 0;
  const after = mailboxInAccountUnread(toMailbox) ? 1 : 0;
  return after - before;
}
