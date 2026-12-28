import { HIDDEN_NOTICE_TABS } from "./hiddenNotice.ts";
import type { InboxTab, Nav } from "./types.ts";

/** Gmail search that holds every unread thread behind one sidebar row, plus the badge labels to clear. */
export type MarkReadSweep = {
  query: string;
  labelIds: string[];
};

const CATEGORY: Record<string, { query: string; labelId: string }> = {
  // Primary is inbox minus the other categories. `category:primary` requires
  // CATEGORY_PERSONAL, which categories-off accounts and uncategorised inbox
  // mail do not carry — those threads stayed unread in Gmail.
  primary: {
    query: "is:unread in:inbox -category:social -category:promotions -category:updates -category:forums",
    labelId: "CATEGORY_PERSONAL",
  },
  social: { query: "is:unread category:social", labelId: "CATEGORY_SOCIAL" },
  promotions: { query: "is:unread category:promotions", labelId: "CATEGORY_PROMOTIONS" },
  updates: { query: "is:unread category:updates", labelId: "CATEGORY_UPDATES" },
  forums: { query: "is:unread category:forums", labelId: "CATEGORY_FORUMS" },
};

const MAILBOX: Record<string, { query: string; labelId: string }> = {
  inbox: { query: "is:unread in:inbox", labelId: "INBOX" },
  sent: { query: "is:unread in:sent", labelId: "SENT" },
  drafts: { query: "is:unread in:drafts", labelId: "DRAFT" },
  spam: { query: "is:unread in:spam", labelId: "SPAM" },
  trash: { query: "is:unread in:trash", labelId: "TRASH" },
};

const LABEL_ID = /^Label_[A-Za-z0-9_-]{1,80}$/;

/** A Gmail label as the renderer knows it: id for badges, name for search. */
export type MarkReadLabel = { id: string; name: string };

/**
 * Gmail's `label:` operator takes the display name, never the `Label_123` id.
 * `label:Label_123` matches nothing, so the sweep cleared the badge locally
 * while Gmail kept every message unread. Same quoting as autoReadFilter.
 */
export function labelSearchTerm(name: string): string | null {
  const cleaned = name.replace(/"/g, "").trim();
  if (!cleaned || cleaned.length > 225) return null;
  if (/^[A-Za-z0-9_./+-]+$/.test(cleaned)) return `label:${cleaned}`;
  return `label:"${cleaned}"`;
}

function sweepForLabel(id: string, labels: readonly MarkReadLabel[], fallbackName?: string): MarkReadSweep | null {
  if (!LABEL_ID.test(id)) return null;
  const name = labels.find((label) => label.id === id)?.name ?? fallbackName;
  // Without the name there is no Gmail search that matches this label.
  // Returning null keeps the badge honest instead of zeroing it on a no-op.
  if (!name) return null;
  const term = labelSearchTerm(name);
  return term ? { query: `is:unread ${term}`, labelIds: [id] } : null;
}

/**
 * The Gmail search for Mark all as read on this row.
 * Snoozed, Scheduled, and Waiting have no Gmail mailbox, so they stay on the threads stored here.
 */
export function markReadSweep(
  nav: Nav,
  todoLabelId: string | null,
  labels: readonly MarkReadLabel[] = [],
): MarkReadSweep | null {
  if (nav.kind === "tab") {
    const row = CATEGORY[nav.tab];
    return row ? { query: row.query, labelIds: [row.labelId] } : null;
  }
  if (nav.kind === "mailbox" && nav.mailbox === "archive") {
    return { query: "is:unread -in:inbox -in:spam -in:trash -in:drafts", labelIds: [] };
  }
  if (nav.kind === "mailbox") {
    const row = MAILBOX[nav.mailbox];
    return row ? { query: row.query, labelIds: [row.labelId] } : null;
  }
  if (nav.kind === "all") {
    return { query: "is:unread {in:inbox in:sent in:drafts} -in:spam -in:trash", labelIds: [] };
  }
  if (nav.kind === "unread") {
    return { query: "is:unread -in:spam -in:trash", labelIds: [] };
  }
  if (nav.kind === "label") return sweepForLabel(nav.id, labels);
  if (nav.kind === "todo" && todoLabelId) {
    // The To do backing label's name is fixed (todo.ts TODO_GMAIL_LABEL_NAME),
    // so this sweep works even before the label list reaches the caller.
    return sweepForLabel(todoLabelId, labels, "z8l/To do");
  }
  return null;
}

/**
 * Mark all as read for this row. Inbox includes every category tab folded into it.
 * One search when the whole mailbox is Inbox; one search per category otherwise.
 */
export function markReadSweeps(
  nav: Nav,
  todoLabelId: string | null,
  foldTabs: readonly InboxTab[] = [],
  labels: readonly MarkReadLabel[] = [],
): MarkReadSweep[] {
  if (nav.kind === "tab" && nav.tab === "primary" && foldTabs.length > 0) {
    const folded = HIDDEN_NOTICE_TABS.filter((tab) => foldTabs.includes(tab));
    if (folded.length === HIDDEN_NOTICE_TABS.length) {
      return [{ query: "is:unread in:inbox", labelIds: ["INBOX"] }];
    }
    const tabs: InboxTab[] = ["primary", ...folded];
    return tabs.flatMap((tab) => {
      const row = CATEGORY[tab];
      return row ? [{ query: row.query, labelIds: [row.labelId] }] : [];
    });
  }
  const one = markReadSweep(nav, todoLabelId, labels);
  return one ? [one] : [];
}
