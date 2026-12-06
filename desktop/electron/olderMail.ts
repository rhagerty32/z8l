import { createHash } from "node:crypto";
import type { InboxTab, Mailbox } from "./types.js";

/** How many already-cached list pages to skip before returning, per scroll. */
export const OLDER_LIST_CAP = 4;

export type OlderQuery = {
  /** Key in `MailCache.pageCursors`. `""` means this list is exhausted. */
  key: string;
  labelIds?: string[];
  query?: string;
  pageSize: number;
};

export type ThreadIdPage = {
  ids: string[];
  nextPageToken?: string;
};

const PAGE_SIZE = 10;

/** One Gmail search page. Each new thread is a metadata `threads.get` (40 units). */
export const SEARCH_PAGE_SIZE = 30;

const MAX_SEARCH_QUERY = 500;

const TAB_LABEL: Record<InboxTab, string> = {
  primary: "CATEGORY_PERSONAL",
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

const MAILBOX_LABEL: Record<Exclude<Mailbox, "archive">, string> = {
  inbox: "INBOX",
  sent: "SENT",
  drafts: "DRAFT",
  trash: "TRASH",
  spam: "SPAM",
};

/**
 * Walk `threads.list` until a page contains ids we do not already have, or the
 * list ends, or `cap` pages have been skipped. The returned token is the page
 * after the one we stopped on; store it so the next scroll does not repeat.
 */
export async function listUntilNew(
  known: Set<string>,
  startToken: string | undefined,
  list: (pageToken: string | undefined) => Promise<ThreadIdPage>,
  cap = OLDER_LIST_CAP,
): Promise<{ ids: string[]; nextToken: string; exhausted: boolean }> {
  let token = startToken;
  let skipped = 0;
  while (true) {
    const page = await list(token);
    const fresh = page.ids.filter((id) => !known.has(id));
    const nextToken = page.nextPageToken ?? "";
    if (fresh.length > 0 || nextToken === "" || skipped + 1 >= cap) {
      return { ids: fresh, nextToken, exhausted: nextToken === "" };
    }
    token = nextToken;
    skipped += 1;
  }
}

/** Which Gmail list backs the sidebar the user is scrolling. `null` is a local view. */
export function olderQuery(request: unknown): OlderQuery | null {
  if (!request || typeof request !== "object") return null;
  const kind = (request as { kind?: unknown }).kind;
  if (kind === "z8l") return box("box:inbox", ["INBOX"]);
  if (kind === "unread") return { key: "q:unread", query: "is:unread -in:spam -in:trash", pageSize: PAGE_SIZE };
  if (kind === "mailbox") {
    const mailbox = (request as { mailbox?: unknown }).mailbox;
    if (mailbox === "archive") {
      return { key: "box:archive", query: "-in:inbox -in:sent -in:draft -in:spam -in:trash", pageSize: PAGE_SIZE };
    }
    if (typeof mailbox === "string" && mailbox in MAILBOX_LABEL) {
      const label = MAILBOX_LABEL[mailbox as Exclude<Mailbox, "archive">];
      return box(`box:${mailbox}`, [label]);
    }
    return null;
  }
  if (kind === "tab") {
    const tab = (request as { tab?: unknown }).tab;
    if (typeof tab !== "string" || !(tab in TAB_LABEL)) return null;
    return box(`box:tab:${tab}`, ["INBOX", TAB_LABEL[tab as InboxTab]]);
  }
  if (kind === "label") {
    const id = (request as { id?: unknown }).id;
    if (typeof id !== "string" || !/^Label_[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
    return box(`label:${id}`, [id]);
  }
  return null;
}

function box(key: string, labelIds: string[]): OlderQuery {
  return { key, labelIds, pageSize: PAGE_SIZE };
}

/** Gmail `q` for a command-bar search. The cursor key is a hash so long queries stay short. */
export function searchQuery(request: unknown): { spec: OlderQuery; more: boolean } | null {
  if (!request || typeof request !== "object") return null;
  const query = (request as { query?: unknown }).query;
  const more = (request as { more?: unknown }).more;
  if (typeof query !== "string") return null;
  if (more !== undefined && typeof more !== "boolean") return null;
  const trimmed = query.trim();
  if (!trimmed || trimmed.length > MAX_SEARCH_QUERY) return null;
  return {
    more: more === true,
    spec: { key: searchCursorKey(trimmed), query: trimmed, pageSize: SEARCH_PAGE_SIZE },
  };
}

export function searchCursorKey(query: string): string {
  const digest = createHash("sha256").update(query.trim().toLowerCase()).digest("hex").slice(0, 16);
  return `search:${digest}`;
}

/**
 * What we send as Gmail `q`. The API parses operators, quotes, and `OR`
 * itself. Rewriting a sentence does not reach the website's "Most relevant"
 * set — that ranking is not on `messages.list` or `threads.list`.
 */
export function gmailSearchText(query: string): string {
  return query.trim().replace(/\s+/g, " ");
}
