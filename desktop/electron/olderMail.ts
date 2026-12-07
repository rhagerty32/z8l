import { createHash } from "node:crypto";
import type { Conversation, InboxTab, Mailbox, Message } from "./types.js";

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
 * set — that ranking is not on `messages.list` or `threads.list`.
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
