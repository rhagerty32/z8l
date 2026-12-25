import type { InboxTab, Mailbox, Nav } from "./types.ts";

/** Matches `PAGE_SIZE` in the main-process older-mail query. One Gmail page of rows. */
export const OLDER_PAGE_ROWS = 50;

/**
 * How close to the bottom still counts as "load more".
 * This is the loading row, not a whole page. The new chunk lands below it and
 * stays there; the next chunk starts when that row is on screen again.
 */
export const OLDER_NEAR_PX = 120;

/**
 * Inbox pages that added nothing to the list on screen. A z8l bucket hides most of Inbox,
 * so a short cap stops before the next thread for that bucket arrives.
 */
export const OLDER_MISS_CAP = 40;

/** What the sidebar is showing, when that view is a Gmail list we can page. */
export type LoadOlderRequest = (
  | { kind: "mailbox"; mailbox: Mailbox }
  | { kind: "tab"; tab: InboxTab; foldTabs?: InboxTab[] }
  | { kind: "z8l" }
  | { kind: "unread" }
  | { kind: "all" }
  | { kind: "label"; id: string }
  | { kind: "search"; query: string }
) & {
  /** Day after the oldest row, `YYYY/MM/DD`, so Gmail includes that day. */
  before?: string;
  /** Last message of the oldest row. Only threads strictly older than this are kept. */
  olderThan?: string;
  /** How far the background fill should go. Count, or a date plus the bar's goal. */
  backfill?: { threads: number; beforeMs: number | null; goal: number };
};

/** Day after an ISO time, in local time. Gmail `before:` takes `YYYY/MM/DD` and excludes that day. */
export function gmailBeforeDay(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + 1);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}/${m}/${d}`;
}

export type LoadOlderResult = { added: number; exhausted: boolean };

/**
 * Waiting, snoozed, and scheduled are local. A Gmail search pages while that
 * search is still open and Gmail has another page.
 */
export function loadOlderRequest(
  nav: Nav,
  searchQuery: string,
  remote: { query: string; exhausted: boolean } | null,
  _foldTabs: readonly InboxTab[] = [],
  todoLabelId: string | null = null,
): LoadOlderRequest | null {
  const query = searchQuery.trim();
  if (query) {
    if (remote && remote.query === query && !remote.exhausted) return { kind: "search", query };
    return null;
  }
  switch (nav.kind) {
    case "mailbox":
      return { kind: "mailbox", mailbox: nav.mailbox };
    case "tab": {
      // Primary is inbox-minus-other-categories locally, not the
      // CATEGORY_PERSONAL label: categories-off accounts and unlabeled inbox
      // mail have no such label, and a sent reply can strip it from the
      // thread's derived tab. Page the whole inbox and filter locally
      // (the miss cap walks pages that are mostly other categories).
      if (nav.tab === "primary") return { kind: "mailbox", mailbox: "inbox" };
      return { kind: "tab", tab: nav.tab };
    }
    case "todo":
      // To do is a real Gmail label; page it like any label list so older
      // to-dos beyond the cached window can arrive.
      return todoLabelId ? { kind: "label", id: todoLabelId } : null;
    case "z8l":
      return { kind: "z8l" };
    case "unread":
      return { kind: "unread" };
    case "all":
      return { kind: "all" };
    case "label":
      return { kind: "label", id: nav.id };
    default:
      return null;
  }
}

/** Cache key of the Gmail list behind a sidebar view. Matches the main process. */
export function listPrefixKey(
  nav: Nav,
  _foldTabs: readonly InboxTab[] = [],
  todoLabelId: string | null = null,
): string | null {
  const request = loadOlderRequest(nav, "", null, _foldTabs, todoLabelId);
  if (!request || request.kind === "search") return null;
  switch (request.kind) {
    case "z8l":
      return "box:inbox";
    case "mailbox":
      return `box:${request.mailbox}`;
    case "tab":
      return `box:tab:${request.tab}`;
    case "unread":
      return "q:unread";
    case "all":
      return "q:all";
    case "label":
      return `label:${request.id}`;
    default:
      return null;
  }
}

/**
 * What to do after one older page. Rows that showed up sit below the fold, so the viewport
 * stays put. A page that did not show up (another z8l bucket) keeps walking until the cap.
 */
export function olderFollowUp(input: { grew: boolean; misses: number; gap: number }): {
  misses: number;
  stalled: boolean;
  again: boolean;
} {
  const misses = input.grew ? 0 : input.misses + 1;
  const stalled = misses >= OLDER_MISS_CAP;
  // A chunk that showed up replaced the loader. The next one waits until that row is on screen again.
  const again = !input.grew && input.gap <= OLDER_NEAR_PX && !stalled;
  return { misses, stalled, again };
}

