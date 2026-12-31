import { accountUnreadThreads } from "./unreadAccount.js";

/** Gmail `labels.get` thread counts. Drafts uses `threadsTotal`; every other badge uses `threadsUnread`. */
export type ThreadCount = { threadsUnread: number; threadsTotal: number };

export type LabelCounts = Record<string, ThreadCount>;

export type CountedThread = {
  mailbox: string;
  inboxTab: string | null;
  userLabelIDs: string[];
  unread: boolean;
};

/** Labels the sidebar can show a Gmail total for. Archive has no label. */
export const SIDEBAR_SYSTEM_LABELS = [
  "INBOX",
  "SENT",
  "DRAFT",
  "SPAM",
  "TRASH",
  "UNREAD",
  "CATEGORY_PERSONAL",
  "CATEGORY_SOCIAL",
  "CATEGORY_PROMOTIONS",
  "CATEGORY_UPDATES",
  "CATEGORY_FORUMS",
] as const;

const MAILBOX_LABEL: Record<string, string> = {
  inbox: "INBOX",
  sent: "SENT",
  drafts: "DRAFT",
  trash: "TRASH",
  spam: "SPAM",
};

const TAB_LABEL: Record<string, string> = {
  primary: "CATEGORY_PERSONAL",
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

export function sidebarLabelIds(userLabelIds: string[]): string[] {
  const ids: string[] = [...SIDEBAR_SYSTEM_LABELS];
  for (const id of userLabelIds) {
    if (/^Label_[A-Za-z0-9_-]{1,80}$/.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function unreadLabelIds(thread: CountedThread): string[] {
  const ids = ["UNREAD"];
  const box = MAILBOX_LABEL[thread.mailbox];
  if (box) ids.push(box);
  if (thread.mailbox === "inbox" && thread.inboxTab) {
    const tab = TAB_LABEL[thread.inboxTab];
    if (tab) ids.push(tab);
  }
  for (const id of thread.userLabelIDs) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function bump(counts: LabelCounts, id: string, field: keyof ThreadCount, delta: number) {
  const row = counts[id] ?? { threadsUnread: 0, threadsTotal: 0 };
  counts[id] = { ...row, [field]: Math.max(0, row[field] + delta) };
}

/** Move one thread between the labels that count it. Unknown labels are left alone until the next sync. */
export function shiftLabelCounts(counts: LabelCounts, before: CountedThread, after: CountedThread): LabelCounts {
  const next: LabelCounts = {};
  for (const [id, row] of Object.entries(counts)) next[id] = { ...row };
  if (before.unread) {
    for (const id of unreadLabelIds(before)) {
      if (next[id]) bump(next, id, "threadsUnread", -1);
    }
  }
  if (after.unread) {
    for (const id of unreadLabelIds(after)) {
      if (next[id]) bump(next, id, "threadsUnread", 1);
    }
  }
  if (before.mailbox === "drafts" && next.DRAFT) bump(next, "DRAFT", "threadsTotal", -1);
  if (after.mailbox === "drafts" && next.DRAFT) bump(next, "DRAFT", "threadsTotal", 1);
  // A user label's total moves with membership, whatever the mailbox: the
  // To do badge reads threadsTotal, so marking a thread must move it now,
  // not at the next counts refresh. Trashing keeps the label (and total);
  // only adding/removing the label itself shifts it.
  for (const id of before.userLabelIDs) {
    if (!after.userLabelIDs.includes(id) && next[id]) bump(next, id, "threadsTotal", -1);
  }
  for (const id of after.userLabelIDs) {
    if (!before.userLabelIDs.includes(id) && next[id]) bump(next, id, "threadsTotal", 1);
  }
  return next;
}

export function accountUnreadFromCounts(counts: LabelCounts | null | undefined): number | null {
  if (!counts?.UNREAD || !counts.SPAM || !counts.TRASH) return null;
  return accountUnreadThreads({
    unread: counts.UNREAD.threadsUnread,
    spam: counts.SPAM.threadsUnread,
    trash: counts.TRASH.threadsUnread,
  });
}

export function labelCountsEqual(a: LabelCounts | null | undefined, b: LabelCounts | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const left = a[key];
    const right = b[key];
    if (!left || !right) return false;
    if (left.threadsUnread !== right.threadsUnread || left.threadsTotal !== right.threadsTotal) return false;
  }
  return true;
}

export function normalizeLabelCounts(value: unknown): LabelCounts | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: LabelCounts = {};
  for (const [id, row] of Object.entries(value)) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue;
    if (!row || typeof row !== "object") continue;
    const unread = (row as { threadsUnread?: unknown }).threadsUnread;
    const total = (row as { threadsTotal?: unknown }).threadsTotal;
    if (typeof unread !== "number" || typeof total !== "number") continue;
    if (!Number.isInteger(unread) || !Number.isInteger(total) || unread < 0 || total < 0) continue;
    out[id] = { threadsUnread: unread, threadsTotal: total };
  }
  return Object.keys(out).length > 0 ? out : null;
}
