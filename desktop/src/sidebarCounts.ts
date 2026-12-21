import { HIDDEN_NOTICE_TABS } from "./hiddenNotice.ts";
import type { InboxTab, Nav } from "./types.ts";

/** Thread counts from `users.labels.get`. Drafts uses `threadsTotal`; the other rows use `threadsUnread`. */
export type ThreadCount = { threadsUnread: number; threadsTotal: number };

export type LabelCounts = Record<string, ThreadCount>;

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

/**
 * Gmail's count for a sidebar row, or null when that row is not a Gmail label
 * (z8l buckets, archive, waiting, snoozed, scheduled) or the counts have not arrived.
 */
export function remoteNavCount(counts: LabelCounts | null | undefined, nav: Nav): number | null {
  if (!counts) return null;
  if (nav.kind === "unread") {
    const unread = counts.UNREAD;
    const spam = counts.SPAM;
    const trash = counts.TRASH;
    if (!unread || !spam || !trash) return null;
    return Math.max(0, unread.threadsUnread - spam.threadsUnread - trash.threadsUnread);
  }
  if (nav.kind === "tab") {
    const row = counts[TAB_LABEL[nav.tab] ?? ""];
    return row ? row.threadsUnread : null;
  }
  if (nav.kind === "mailbox") {
    if (nav.mailbox === "archive") return null;
    const row = counts[MAILBOX_LABEL[nav.mailbox] ?? ""];
    if (!row) return null;
    return nav.mailbox === "drafts" ? row.threadsTotal : row.threadsUnread;
  }
  if (nav.kind === "label") {
    const row = counts[nav.id];
    return row ? row.threadsUnread : null;
  }
  if (nav.kind === "todo") return null;
  return null;
}

/**
 * Unread for Inbox. Hidden category tabs fold into this row, so the badge is
 * Primary plus those categories — or INBOX when every category row is off.
 */
export function remoteInboxUnread(counts: LabelCounts | null | undefined, foldTabs: readonly InboxTab[]): number | null {
  if (!counts) return null;
  const folded = HIDDEN_NOTICE_TABS.filter((tab) => foldTabs.includes(tab));
  if (folded.length === HIDDEN_NOTICE_TABS.length) {
    const inbox = counts.INBOX;
    return inbox ? inbox.threadsUnread : null;
  }
  const primary = remoteNavCount(counts, { kind: "tab", tab: "primary" });
  if (folded.length === 0) return primary;
  if (primary === null) return null;
  let total = primary;
  for (const tab of folded) {
    const n = remoteNavCount(counts, { kind: "tab", tab });
    if (n === null) return null;
    total += n;
  }
  return total;
}

/**
 * Unread threads Gmail reports for a row.
 * Drafts' sidebar badge is every draft. This count is only the unread ones.
 */
export function remoteUnreadForNav(counts: LabelCounts | null | undefined, nav: Nav): number | null {
  if (!counts) return null;
  if (nav.kind === "mailbox" && nav.mailbox === "drafts") {
    const row = counts.DRAFT;
    return row ? row.threadsUnread : null;
  }
  if (nav.kind === "tab" || (nav.kind === "mailbox" && nav.mailbox !== "archive") || nav.kind === "label") {
    return remoteNavCount(counts, nav);
  }
  return null;
}
