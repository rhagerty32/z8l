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
 * Unread Primary threads from label counts. Primary is inbox-minus-other-
 * categories, not just CATEGORY_PERSONAL: categories-off accounts and
 * unlabeled inbox mail carry no category label at all. Label counts overlap
 * (one thread can sit in two categories), so neither PERSONAL alone nor
 * INBOX-minus-others is exact; take the larger, capped at INBOX. Null when
 * the counts needed are missing.
 */
export function remotePrimaryUnread(counts: LabelCounts | null | undefined): number | null {
  if (!counts) return null;
  const personal = counts.CATEGORY_PERSONAL;
  const inbox = counts.INBOX;
  if (!inbox) return personal ? personal.threadsUnread : null;
  let others = 0;
  for (const tab of HIDDEN_NOTICE_TABS) {
    const row = counts[TAB_LABEL[tab] ?? ""];
    if (!row) return personal ? Math.min(personal.threadsUnread, inbox.threadsUnread) : null;
    others += row.threadsUnread;
  }
  const derived = Math.max(0, inbox.threadsUnread - others);
  return Math.min(inbox.threadsUnread, Math.max(personal?.threadsUnread ?? 0, derived));
}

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
    // UNREAD minus SPAM minus TRASH double-subtracts a thread unread in both,
    // and removes inbox+spam threads the Unread list still shows. The inbox
    // unread count is a floor: those threads are all in the Unread list.
    const derived = Math.max(0, unread.threadsUnread - spam.threadsUnread - trash.threadsUnread);
    const inbox = counts.INBOX?.threadsUnread ?? 0;
    return Math.min(unread.threadsUnread, Math.max(derived, inbox));
  }
  if (nav.kind === "tab") {
    if (nav.tab === "primary") return remotePrimaryUnread(counts);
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
  // Summing category label counts double-counts a thread in two folded
  // categories; distinct unread inbox threads cannot exceed INBOX. The
  // inbox-minus-unfolded derivation also catches unlabeled mail the sum
  // misses. Take the larger estimate, capped at INBOX.
  const inbox = counts.INBOX;
  if (!inbox) return total;
  let unfolded = 0;
  for (const tab of HIDDEN_NOTICE_TABS) {
    if (folded.includes(tab)) continue;
    const row = counts[TAB_LABEL[tab] ?? ""];
    if (!row) return Math.min(total, inbox.threadsUnread);
    unfolded += row.threadsUnread;
  }
  const derived = Math.max(0, inbox.threadsUnread - unfolded);
  return Math.min(inbox.threadsUnread, Math.max(total, derived));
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
