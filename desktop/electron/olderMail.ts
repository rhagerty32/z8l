import { createHash } from "node:crypto";
import type { Conversation, InboxTab, Mailbox, Message } from "./types.js";

/** How many Gmail pages one scroll may walk while gathering a full chunk of new threads. */
export const OLDER_LIST_CAP = 12;

export type OlderQuery = {
  /** Key in `MailCache.pageCursors`. `""` means this list is exhausted. */
  key: string;
  labelIds?: string[];
  query?: string;
  /**
   * Threads wanted per page. Every list is `messages.list` collapsed to
   * threads (`threads.list` skips mail the website shows), so a page may
   * walk extra message pages to reach this many threads.
   */
  pageSize: number;
};

export type ThreadIdPage = {
  ids: string[];
  nextPageToken?: string;
};

const PAGE_SIZE = 50;

/** First screen of a list the user just opened. The rest of the fill follows at `PAGE_SIZE`. */
export const FIRST_LIST_ROWS = 20;

/** A short first page so the list on screen can paint before the long fill. */
export function firstListQuery(query: OlderQuery): OlderQuery {
  if (query.pageSize <= FIRST_LIST_ROWS) return query;
  return { ...query, pageSize: FIRST_LIST_ROWS };
}

/**
 * Threads of one list to download before the user scrolls there. This is metadata
 * only (headers and a snippet). Full bodies stay on open. At about 1KB a message,
 * 5,000 threads is a few megabytes in SQLite and fine to keep in memory with the
 * rest of the mailbox. Scrolling past the cap still loads a page on demand.
 */
export const OLDER_PREFETCH_THREADS = 5000;

/** Background fill keeps going while this list is short of the cap and Gmail has more. */
export function olderPrefetchRoom(
  prefixLength: number,
  exhausted: boolean,
  cap = OLDER_PREFETCH_THREADS,
): boolean {
  if (exhausted || !Number.isFinite(prefixLength) || prefixLength < 0) return false;
  return prefixLength < cap;
}

/** Progress for the sidebar while a list is filling. Hidden once the cap is met or Gmail runs out. */
export type ListFill = {
  have: number;
  goal: number;
  /** Threads actually saved. The bar's have can lag so the percent never steps back. */
  saved?: number;
  /** The list on screen: Inbox, Primary, a label name. */
  list?: string;
  /** Chosen thread cap. Null when the fill runs to a date or until Gmail runs out. */
  cap?: number | null;
  /** Oldest message to reach, epoch ms. Null for a count or all-time fill. */
  until?: number | null;
  /** Oldest saved thread in this fill, epoch ms. A date fill measures from here. */
  oldest?: number | null;
};

export function listFillProgress(
  have: number,
  exhausted: boolean,
  active: boolean,
  cap = OLDER_PREFETCH_THREADS,
): ListFill | null {
  if (!active || exhausted || !Number.isFinite(have) || have >= cap) return null;
  return { have: Math.max(0, Math.floor(have)), goal: cap };
}

/**
 * The open-ended goal is `ceil(have / 0.75)`, which makes the shown percent tick
 * 75, 74, 75 as each thread arrives. A fill only moves forward until it ends.
 * A new target (a different cap or date) may start lower.
 */
export function forwardFill(prev: ListFill | null, next: ListFill | null, sameTarget: boolean): ListFill | null {
  if (!next) return null;
  if (!prev || !sameTarget || prev.goal <= 0 || next.goal <= 0) return next;
  const prevPct = Math.floor((prev.have / prev.goal) * 100);
  const nextPct = Math.floor((next.have / next.goal) * 100);
  if (nextPct < prevPct) return { ...next, have: prev.have, goal: prev.goal };
  return next;
}

/** One Gmail search page. Each new thread is a metadata `threads.get` (40 units). */
export const SEARCH_PAGE_SIZE = 30;

const MAX_SEARCH_QUERY = 500;

/**
 * Primary is inbox minus the other categories — not `CATEGORY_PERSONAL`
 * membership. Accounts with categories off, and inbox mail Gmail never
 * categorised, have no CATEGORY_PERSONAL label; requiring it emptied Primary.
 */
export const PRIMARY_QUERY =
  "in:inbox -category:social -category:promotions -category:updates -category:forums";

const TAB_LABEL: Record<InboxTab, string> = {
  primary: "CATEGORY_PERSONAL",
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

const FOLD_TABS: readonly InboxTab[] = ["social", "promotions", "updates", "forums"];

function foldTabsOf(request: unknown): InboxTab[] {
  if (!request || typeof request !== "object") return [];
  const raw = (request as { foldTabs?: unknown }).foldTabs;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return FOLD_TABS.filter((tab) => raw.includes(tab));
}

const MAILBOX_LABEL: Record<Exclude<Mailbox, "archive">, string> = {
  inbox: "INBOX",
  sent: "SENT",
  drafts: "DRAFT",
  trash: "TRASH",
  spam: "SPAM",
};

/**
 * Walk list pages until `target` new ids are collected, the list ends, or
 * `cap` pages have been read. The returned token is the page after the one we
 * stopped on; store it so the next scroll does not repeat.
 */
export async function listUntilNew(
  known: Set<string>,
  startToken: string | undefined,
  list: (pageToken: string | undefined) => Promise<ThreadIdPage>,
  cap = OLDER_LIST_CAP,
  target = 1,
): Promise<{ ids: string[]; nextToken: string; exhausted: boolean }> {
  const ids: string[] = [];
  const seen = new Set<string>();
  let token = startToken;
  let pages = 0;
  let nextToken = "";
  while (pages < cap) {
    const page = await list(token);
    pages += 1;
    nextToken = page.nextPageToken ?? "";
    for (const id of page.ids) {
      if (known.has(id) || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    if (nextToken === "" || nextToken === token || ids.length >= target) break;
    token = nextToken;
  }
  return { ids, nextToken, exhausted: nextToken === "" };
}

/**
 * The pages of a newest-first Gmail list that are already fully downloaded, in that order.
 * Stops at the first page that is missing a thread. `nextToken` is what fetches that page
 * (`undefined` is the first page, `""` means the list ended).
 */
export async function contiguousPrefix(
  known: Set<string>,
  list: (pageToken: string | undefined) => Promise<ThreadIdPage>,
  cap = 40,
  onPage?: (ids: string[]) => void,
): Promise<{ ids: string[]; nextToken: string | undefined; exhausted: boolean }> {
  const ids: string[] = [];
  let token: string | undefined;
  for (let pages = 0; pages < cap; pages += 1) {
    const page = await list(token);
    if (page.ids.some((id) => !known.has(id))) return { ids, nextToken: token, exhausted: false };
    for (const id of page.ids) if (!ids.includes(id)) ids.push(id);
    onPage?.(ids.slice());
    if (!page.nextPageToken || page.nextPageToken === token) {
      return { ids, nextToken: page.nextPageToken ? token : "", exhausted: !page.nextPageToken };
    }
    token = page.nextPageToken;
  }
  return { ids, nextToken: token, exhausted: false };
}

/** Add thread ids to the end of a newest-first prefix. Ids already in it stay where they are. */
export function extendPrefix(prefix: readonly string[], ids: readonly string[]): string[] {
  if (ids.length === 0) return prefix.slice();
  const seen = new Set(prefix);
  const extra = ids.filter((id) => !seen.has(id));
  return extra.length === 0 ? prefix.slice() : [...prefix, ...extra];
}

/**
 * How many ids from the start of a page are safe to show. Stops at the first id that is
 * not downloaded yet, so a later thread on the page cannot appear before an earlier one.
 */
export function readyPrefixLength(ids: readonly string[], ready: ReadonlySet<string>): number {
  let end = 0;
  while (end < ids.length && ready.has(ids[end]!)) end += 1;
  return end;
}

type ListedThread = {
  gmailThreadID?: string;
  mailbox: string;
  inboxTab?: string | null;
  unread?: boolean;
  userLabelIDs?: string[];
  /** A sent message on a thread that also stays in the inbox. */
  inSent?: boolean;
  /** A spam message on a thread whose mailbox is elsewhere (SPAM+INBOX). */
  inSpam?: boolean;
  /** A trashed message on a thread whose mailbox is elsewhere. */
  inTrash?: boolean;
};

/**
 * A thread that just arrived (history, peek) belongs at the top of every list it is on.
 * Lists that have no prefix yet are left alone; the next scroll builds those from Gmail's order.
 */
export function admitToPrefixes(
  prefixes: Record<string, string[]>,
  conversations: readonly ListedThread[],
): Record<string, string[]> {
  let next = prefixes;
  const add = (key: string, id: string) => {
    const list = next[key];
    if (!list || list.includes(id)) return;
    if (next === prefixes) next = { ...prefixes };
    next[key] = [id, ...list];
  };
  for (const conversation of conversations) {
    const id = conversation.gmailThreadID;
    if (!id) continue;
    if (
      conversation.mailbox === "inbox" ||
      conversation.mailbox === "sent" ||
      conversation.mailbox === "drafts" ||
      conversation.mailbox === "trash" ||
      conversation.mailbox === "spam" ||
      conversation.mailbox === "archive"
    ) {
      add(`box:${conversation.mailbox}`, id);
    }
    if (conversation.inSent && conversation.mailbox !== "sent") add("box:sent", id);
    if (conversation.inSpam && conversation.mailbox !== "spam") add("box:spam", id);
    if (conversation.inTrash && conversation.mailbox !== "trash") add("box:trash", id);
    if (conversation.mailbox === "inbox" && conversation.inboxTab) add(`box:tab:${conversation.inboxTab}`, id);
    if (
      conversation.mailbox !== "spam" &&
      conversation.mailbox !== "trash" &&
      conversation.mailbox !== "drafts" &&
      conversation.mailbox !== "archive"
    ) {
      add("q:all", id);
    }
    if (conversation.unread && conversation.mailbox !== "spam" && conversation.mailbox !== "trash") add("q:unread", id);
    for (const label of conversation.userLabelIDs ?? []) {
      if (/^Label_[A-Za-z0-9_-]{1,80}$/.test(label)) add(`label:${label}`, id);
    }
  }
  return next;
}

/** Which Gmail list backs the sidebar the user is scrolling. `null` is a local view. */
export function olderQuery(request: unknown): OlderQuery | null {
  return olderQueryFor(request);
}

function olderQueryFor(request: unknown): OlderQuery | null {
  if (!request || typeof request !== "object") return null;
  const kind = (request as { kind?: unknown }).kind;
  if (kind === "z8l") return box("box:inbox", ["INBOX"]);
  // Every unread thread in the account. Spam and trash stay on their own lists.
  if (kind === "unread") return { key: "q:unread", query: "is:unread -in:spam -in:trash", pageSize: PAGE_SIZE };
  if (kind === "all") {
    return { key: "q:all", query: "{in:inbox in:sent in:drafts} -in:spam -in:trash", pageSize: PAGE_SIZE };
  }
  if (kind === "mailbox") {
    const mailbox = (request as { mailbox?: unknown }).mailbox;
    if (mailbox === "archive") {
      return { key: "box:archive", query: "-in:inbox -in:sent -in:draft -in:spam -in:trash", pageSize: PAGE_SIZE };
    }
    if (mailbox === "sent") return { key: "box:sent", query: "in:sent", pageSize: PAGE_SIZE };
    if (typeof mailbox === "string" && mailbox in MAILBOX_LABEL) {
      const label = MAILBOX_LABEL[mailbox as Exclude<Mailbox, "archive">];
      return box(`box:${mailbox}`, [label]);
    }
    return null;
  }
  if (kind === "tab") {
    const tab = (request as { tab?: unknown }).tab;
    if (typeof tab !== "string" || !(tab in TAB_LABEL)) return null;
    const foldTabs = foldTabsOf(request);
    if (tab === "primary" && foldTabs.length > 0) return box("box:inbox", ["INBOX"]);
    if (tab === "primary") return { key: "box:tab:primary", query: PRIMARY_QUERY, pageSize: PAGE_SIZE };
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
 * Gmail has no `type:` operator, so a file type becomes the file extensions (and Gmail's own
 * document and spreadsheet classes) it stands for. An unknown value is dropped instead of sent,
 * because `type:zzz` would match nothing at all.
 */
const GMAIL_FILE_TYPE: Record<string, string> = {
  pdf: "filename:pdf",
  image: "filename:(jpg OR jpeg OR png OR heic OR gif)",
  doc: "(filename:(doc OR docx OR pages) OR has:document)",
  sheet: "(filename:(xls OR xlsx OR csv OR numbers) OR has:spreadsheet)",
};
const GMAIL_FILE_TYPE_ALIAS: Record<string, string> = {
  pdfs: "pdf",
  images: "image",
  img: "image",
  photo: "image",
  photos: "image",
  docs: "doc",
  document: "doc",
  sheets: "sheet",
  spreadsheet: "sheet",
};

function gmailFileType(value: string): string | null {
  const key = value.toLowerCase();
  const id = GMAIL_FILE_TYPE_ALIAS[key] ?? key;
  return GMAIL_FILE_TYPE[id] ?? null;
}

/**
 * What we send as Gmail `q`. The API parses operators, quotes, and `OR`
 * itself. Rewriting a sentence does not reach the website's "Most relevant"
 * set — that ranking is not on `messages.list`.
 * The one rewrite is z8l's own `type:` operator, which Gmail does not know.
 */
export function gmailSearchText(query: string): string {
  return query
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^| )type:(\S*)/gi, (_all, lead: string, value: string) => {
      const mapped = gmailFileType(value);
      return mapped ? `${lead}${mapped}` : "";
    })
    .trim()
    .replace(/\s+/g, " ");
}

const IN_SPAM_OR_ANYWHERE = /(^|\s)in:(spam|anywhere)(\s|$)/i;
const EXCLUDE_SPAM = /(^|\s)-in:spam(\s|$)/i;

/** True when the query already asks for Spam (`in:spam` / `in:anywhere`). */
export function gmailQueryIncludesSpam(query: string): boolean {
  return IN_SPAM_OR_ANYWHERE.test(query);
}

/**
 * User search over Gmail: always include Trash (and Spam when asked). Plain searches
 * append `-in:spam` so Spam stays out of default results. `query` is already rewritten
 * (`gmailSearchText` / `gmailFileSearchText`).
 */
export function gmailListWithTrash(query: string): { query: string; includeSpamTrash: true } {
  if (!query || gmailQueryIncludesSpam(query) || EXCLUDE_SPAM.test(query)) {
    return { query, includeSpamTrash: true };
  }
  return { query: `${query} -in:spam`, includeSpamTrash: true };
}

export function gmailSearchRequest(query: string): { query: string; includeSpamTrash: true } {
  return gmailListWithTrash(gmailSearchText(query));
}

/** One page of older mail for the Files section of the command bar. */
export const FILE_SEARCH_PAGE_SIZE = 20;

/**
 * Gmail `q` for a file search: only mail with a file on it, whatever the words and operators say.
 * Returns null when the query has nothing to look for.
 */
export function gmailFileSearchText(query: string): string | null {
  const text = gmailSearchText(query);
  if (!text) return null;
  return `has:attachment ${text}`;
}

/** Request body of a command-bar file search. Anything else is not a search. */
export function fileSearchRequest(request: unknown): { query: string } | null {
  if (!request || typeof request !== "object") return null;
  const query = (request as { query?: unknown }).query;
  if (typeof query !== "string") return null;
  const trimmed = query.trim();
  if (!trimmed || trimmed.length > MAX_SEARCH_QUERY) return null;
  return gmailFileSearchText(trimmed) ? { query: trimmed } : null;
}

/**
 * Gmail thread ids from a file search that still need their part names fetched. List sync stores
 * threads as metadata (snippet, no parts), so a cached thread can hold an old PDF the local index has
 * never seen. Skips threads whose messages are all fully loaded, and ones this session already fetched.
 */
export function threadsNeedingFiles(
  cache: { conversations: Pick<Conversation, "id" | "gmailThreadID">[]; messages: Record<string, Pick<Message, "isPartial">[]> },
  ids: string[],
  alreadyFetched: ReadonlySet<string> = new Set(),
): string[] {
  const byThread = new Map<string, string>();
  for (const conversation of cache.conversations) {
    if (conversation.gmailThreadID) byThread.set(conversation.gmailThreadID, conversation.id);
  }
  const wanted: string[] = [];
  for (const id of new Set(ids)) {
    const conversationID = byThread.get(id);
    if (!conversationID) {
      wanted.push(id);
      continue;
    }
    if (alreadyFetched.has(id)) continue;
    const messages = cache.messages[conversationID] ?? [];
    if (messages.length === 0 || messages.some((message) => message.isPartial)) wanted.push(id);
  }
  return wanted;
}
