import { Priority, type PriorityValue } from "./gmailQuota.js";
import { type OlderQuery } from "./olderMail.js";
import { decodeBase64Url } from "./pkce.js";
import { classifyHistoryThreads, countReceivedMessages, missingThreadAction, type WriteEchoes } from "./historyEchoes.js";
import { withheldThreadIDs } from "./sentReconcile.js";
import { GmailAPIClient, GmailAPIError, GmailHistoryTooLargeError, type GmailHistoryRecord, type GmailThread, type GmailThreadDetail } from "./gmailApi.js";
import {
  applyCidDataToMessages,
  collectCidFetches,
  mapThreads,
  stableUuid,
  type MappedMail,
} from "./gmailMap.js";
import type { Conversation, SyncedDelta, SyncedMail } from "./types.js";

const MAX_FETCH_INLINE_BYTES = 2_000_000;
/**
 * A delta touching more threads than a full sync fetches is not worth replaying inline.
 * The thread ids travel on the error so the caller can fetch them after the resync.
 */
export const MAX_DELTA_THREADS = 120;

/** Parked threads fetched on one poll. The rest stay parked for the next poll. */
const PENDING_BATCH = 40;

/** Inbox and Sent pages walked in one catch-up pass after a history gap. */
const CATCH_UP_PAGES = 4;
const CATCH_UP_PAGE = 50;

/**
 * Thread ids on one Inbox/Sent catch-up page that we still need to fetch.
 * Known archived (or otherwise not-inbox) threads Gmail lists in Inbox are
 * included so a reply during a history gap can land back in the mailbox.
 */
/**
 * Known threads Gmail can list in Inbox even though this mailbox currently keeps them
 * elsewhere (archive, sent, trash, drafts). Spam is left out: a spam hit in Inbox is not a restore.
 */
export function isStaleInboxThread(
  conversation: Pick<Conversation, "gmailThreadID" | "mailbox">,
): boolean {
  return Boolean(conversation.gmailThreadID) && conversation.mailbox !== "inbox" && conversation.mailbox !== "spam";
}

export function catchUpRefreshIDs(
  pageIds: readonly string[],
  knownThreadIDs: ReadonlySet<string>,
  seen: ReadonlySet<string>,
  list: "inbox" | "sent",
  staleInboxThreadIDs?: ReadonlySet<string>,
): string[] {
  return pageIds.filter((id) => {
    if (seen.has(id)) return false;
    if (!knownThreadIDs.has(id)) return true;
    return list === "inbox" && Boolean(staleInboxThreadIDs?.has(id));
  });
}

export class GmailSyncError extends Error {
  /** Thread ids from a history batch that was too large to fetch inline. The caller keeps them. */
  constructor(
    readonly kind: "historyExpired",
    readonly threadIDs: readonly string[] = [],
  ) {
    super(kind);
    this.name = "GmailSyncError";
  }
}

export class GmailPartialFetchError extends Error {
  constructor(
    readonly failure: unknown,
    readonly threads: GmailThread[],
    readonly failedThreadIDs: string[] = [],
  ) {
    super(failure instanceof Error ? failure.message : String(failure));
    this.name = "GmailPartialFetchError";
  }
}

/** Sent uses `messages.list` (`in:sent`). `threads.list` skips mail the Sent folder still shows. */
export function listMailboxPage(
  client: GmailAPIClient,
  query: Pick<OlderQuery, "labelIds" | "query" | "pageSize" | "useMessages">,
  pageToken?: string,
) {
  if (query.useMessages) {
    return client.messageThreadPage({ query: query.query, maxResults: query.pageSize, pageToken });
  }
  return client.threadPage({
    labelIds: query.labelIds,
    query: query.query,
    maxResults: query.pageSize,
    pageToken,
  });
}

function failureOf(error: unknown): unknown {
  return error instanceof GmailPartialFetchError ? error.failure : error;
}

function threadsOf(error: unknown): GmailThread[] {
  return error instanceof GmailPartialFetchError ? error.threads : [];
}

function failedOf(error: unknown): string[] {
  return error instanceof GmailPartialFetchError ? error.failedThreadIDs : [];
}

export const GmailSync = {
  inboxLimit: 50,
  sentLimit: 25,
  draftsLimit: 10,
  /** Unknown Gmail drafts one Sync click will fetch. The next click continues. */
  draftSyncCap: 100,
  trashLimit: 10,
  spamLimit: 25,

  async hydrate(
    email: string,
    accessToken: string,
    threadIDs: string[],
    detail: GmailThreadDetail = "metadata",
    priority?: PriorityValue,
    options: HydrateOptions = {},
  ): Promise<SyncedMail> {
    if (threadIDs.length === 0) {
      return { conversations: [], messages: {}, people: [] };
    }
    const client = new GmailAPIClient(accessToken, {
      priority: options.priorityRef?.current ?? priority,
      quotaKey: options.quotaKey,
      priorityRef: options.priorityRef,
    });
    let threads: GmailThread[];
    let failedThreadIDs: string[] = [];
    try {
      threads = await fetchThreads(client, threadIDs, detail);
    } catch (error) {
      threads = threadsOf(error);
      failedThreadIDs = failedOf(error);
      if (threads.length === 0) throw failureOf(error);
      console.log(`[z8l] hydrate: ${failedThreadIDs.length} thread(s) failed, keeping the rest`);
    }
    const mapped = mapThreads(threads, email, detail !== "full");
    if (detail === "full" && !options.skipInlineImages) {
      // Inline images are extra round trips (one per image). Hand the text over first so the
      // bubble is never held on a logo; the images land in a second pass.
      if (options.onBody && threadsNeedCid(threads)) {
        await options.onBody({
          conversations: mapped.conversations,
          messages: copyMessageLists(mapped.messages),
          people: mapped.people,
        });
      }
      await inlineCidAttachments(client, threads, mapped);
    }
    return {
      conversations: mapped.conversations,
      messages: mapped.messages,
      people: mapped.people,
      ...(failedThreadIDs.length > 0 ? { failedThreadIDs } : {}),
    };
  },

  async pull(
    email: string,
    accessToken: string,
    progress: (fraction: number, label: string) => Promise<void> | void,
    onInbox?: (mail: SyncedMail) => Promise<void> | void,
  ): Promise<SyncedMail> {
    const client = new GmailAPIClient(accessToken);
    await progress(0.04, "Connecting to Gmail…");

    const profileTask = client.profile();
    const inboxPageTask = client.threadPage({ labelIds: ["INBOX"], maxResults: this.inboxLimit });
    const sentPageTask = client.messageThreadPage({ query: "in:sent", maxResults: this.sentLimit });
    const draftsPageTask = client.threadPage({ labelIds: ["DRAFT"], maxResults: this.draftsLimit });
    const trashPageTask = client.threadPage({ labelIds: ["TRASH"], maxResults: this.trashLimit });
    const spamPageTask = client.threadPage({ labelIds: ["SPAM"], maxResults: this.spamLimit });

    const orderedIDs: string[] = [];
    const failedThreadIDs: string[] = [];
    const seen = new Set<string>();
    const pageCursors: Record<string, string> = {};
    const listPrefixes: Record<string, string[]> = {};
    const append = (page: { ids: string[]; nextPageToken?: string }, key: string) => {
      for (const id of page.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        orderedIDs.push(id);
      }
      listPrefixes[key] = page.ids;
      pageCursors[key] = page.nextPageToken ?? "";
    };

    await progress(0.08, "Listing inbox…");
    const inboxPage = await inboxPageTask;
    append(inboxPage, "box:inbox");
    const inboxIDs = inboxPage.ids;
    let inboxThreads: GmailThread[] = [];
    if (inboxIDs.length > 0) {
      await progress(0.12, "Loading inbox…");
      const inboxCount = inboxIDs.length;
      try {
        inboxThreads = await fetchThreads(client, inboxIDs, "metadata", async (done) => {
          const fraction = 0.12 + 0.38 * (done / Math.max(inboxCount, 1));
          await progress(fraction, `Loading inbox ${done} of ${inboxCount}…`);
        });
      } catch (error) {
        inboxThreads = threadsOf(error);
        failedThreadIDs.push(...failedOf(error));
        if (inboxThreads.length === 0) throw failureOf(error);
        // One poison thread must not block the whole sync: park it, keep going.
        console.log(`[z8l] sync: parking ${failedOf(error).length} unreadable inbox thread(s)`);
      }
      if (onInbox) {
        const mapped = mapThreads(inboxThreads, email, true);
        await onInbox({
          conversations: mapped.conversations,
          messages: mapped.messages,
          people: mapped.people,
        });
      }
    }

    append(await sentPageTask, "box:sent");
    append(await draftsPageTask, "box:drafts");
    append(await trashPageTask, "box:trash");
    append(await spamPageTask, "box:spam");

    const inboxSet = new Set(inboxIDs);
    const restIDs = orderedIDs.filter((id) => !inboxSet.has(id));
    let restThreads: GmailThread[] = [];
    if (restIDs.length > 0) {
      await progress(0.52, `Fetching ${restIDs.length} more threads…`);
      const restCount = restIDs.length;
      try {
        restThreads = await fetchThreads(client, restIDs, "metadata", async (done) => {
          const fraction = 0.52 + 0.44 * (done / Math.max(restCount, 1));
          await progress(fraction, `Fetching ${done} of ${restCount}…`);
        });
      } catch (error) {
        restThreads = threadsOf(error);
        failedThreadIDs.push(...failedOf(error));
        if (inboxThreads.length === 0 && restThreads.length === 0) throw failureOf(error);
        console.log(`[z8l] sync: parking ${failedOf(error).length} unreadable thread(s)`);
      }
    }

    const mapped = mapThreads([...inboxThreads, ...restThreads], email, true);
    const profile = await profileTask;
    await progress(0.97, "Saving…");
    return {
      conversations: mapped.conversations,
      messages: mapped.messages,
      people: mapped.people,
      historyID: profile.historyId,
      pageCursors,
      listPrefixes,
      ...(failedThreadIDs.length > 0 ? { failedThreadIDs: [...new Set(failedThreadIDs)] } : {}),
    };
  },

  async pullChanges(
    email: string,
    accessToken: string,
    startHistoryId: string,
    options: {
      echoes?: WriteEchoes;
      /** Thread ids from an earlier poll that Gmail was not ready to return. */
      pendingThreadIDs?: readonly string[];
      /** Message ids a parked thread must contain before it may be saved. */
      requiredByThread?: ReadonlyMap<string, readonly string[]>;
      /** Gmail thread ids already stored. A 404 for one of these is a real delete. */
      knownThreadIDs?: ReadonlySet<string>;
      /** Retry parked threads only. Does not read history or move the cursor. */
      pendingOnly?: boolean;
    } = {},
  ): Promise<SyncedDelta> {
    const client = new GmailAPIClient(accessToken);
    const parked = [...new Set((options.pendingThreadIDs ?? []).filter((id) => id.length > 0))];
    const required = new Map<string, string[]>();
    for (const [id, ids] of options.requiredByThread ?? []) {
      if (ids.length > 0) required.set(id, [...ids]);
    }
    const pendingState = (ids: Iterable<string>) => {
      const pendingThreadIDs = [...ids];
      const pendingRequired: Record<string, string[]> = {};
      for (const id of pendingThreadIDs) {
        const need = required.get(id);
        if (need && need.length > 0) pendingRequired[id] = need;
      }
      return {
        pendingThreadIDs,
        ...(Object.keys(pendingRequired).length > 0 ? { pendingRequired } : {}),
      };
    };
    let records: GmailHistoryRecord[] = [];
    let receivedCount = 0;
    let historyID = startHistoryId;
    let fate = new Map<string, "land" | "gone" | "touch">();
    if (!options.pendingOnly) {
      try {
        ({ records, historyId: historyID } = await client.history(startHistoryId));
      } catch (error) {
        if (error instanceof GmailAPIError && error.isNotFound) {
          throw new GmailSyncError("historyExpired");
        }
        if (
          error instanceof GmailAPIError &&
          error.status === 400 &&
          error.message.toLowerCase().includes("history")
        ) {
          throw new GmailSyncError("historyExpired");
        }
        if (error instanceof GmailHistoryTooLargeError) {
          throw new GmailSyncError("historyExpired");
        }
        throw error;
      }
      const classified = classifyHistoryThreads(records, options.echoes);
      if (classified.length > MAX_DELTA_THREADS) {
        throw new GmailSyncError(
          "historyExpired",
          classified.map((row) => row.id),
        );
      }
      receivedCount = countReceivedMessages(records);
      fate = new Map(classified.map((row) => [row.id, row.fate]));
      for (const row of classified) {
        if (row.fate === "land" && row.requireMessageIDs.length > 0) required.set(row.id, row.requireMessageIDs);
        else if (row.fate === "gone") required.delete(row.id);
      }
    }

    const fromHistory = [...fate.keys()];
    const retryNow = parked.filter((id) => !fate.has(id)).slice(0, PENDING_BATCH);
    const deferred = parked.filter((id) => !fate.has(id) && !retryNow.includes(id));
    const fetchIDs = [...retryNow, ...fromHistory];
    if (fetchIDs.length === 0) {
      return {
        conversations: [],
        messages: {},
        people: [],
        removedConversationIDs: [],
        historyID,
        receivedCount,
        ...pendingState(deferred),
      };
    }

    const found: GmailThread[] = [];
    const missing: string[] = [];
    const failed: string[] = [];
    await mapPool(fetchIDs, 4, async (id) => {
      try {
        const thread = await client.threadIfExists(id, "metadata");
        if (thread) found.push(thread);
        else missing.push(id);
      } catch (error) {
        // Auth failure invalidates the whole poll; anything else is one
        // poison thread. Park it for the next poll and land the rest, so a
        // single unreadable thread cannot freeze incremental sync forever.
        if (error instanceof GmailAPIError && error.isUnauthorized) throw error;
        console.log(`[z8l] sync: parking unreadable thread ${id}:`, error instanceof Error ? error.message : error);
        failed.push(id);
      }
    });

    const known = options.knownThreadIDs ?? new Set<string>();
    const pending = new Set([...deferred, ...failed]);
    const removedIDs: string[] = [];
    for (const id of missing) {
      const action = missingThreadAction(fate.get(id), known.has(id));
      if (action === "retry") pending.add(id);
      else if (action === "remove") removedIDs.push(stableUuid("thread", email, id));
    }
    const held = withheldThreadIDs(found, required);
    for (const id of held) pending.add(id);
    const heldSet = new Set(held);
    const mapped = mapThreads(found.filter((thread) => !heldSet.has(thread.id)), email, true);
    return {
      conversations: mapped.conversations,
      messages: mapped.messages,
      people: mapped.people,
      removedConversationIDs: [...new Set(removedIDs)],
      historyID,
      receivedCount,
      ...pendingState(pending),
      ...(held.length > 0 ? { withheldThreadIDs: held } : {}),
    };
  },

  /**
   * Newest Inbox and Sent threads that this mailbox does not have yet, plus known
   * threads Gmail has put back in Inbox (archived locally, then a reply arrived).
   * Stops at the first page that is already stored, so a history gap cannot skip new mail.
   * `restart` walks from the newest page. Otherwise it continues from `cursors`.
   */
  async catchUpNew(
    email: string,
    accessToken: string,
    knownThreadIDs: ReadonlySet<string>,
    cursors: { inbox?: string; sent?: string } | undefined,
    restart: boolean,
    /** Threads stored before this gap. A page made only of these means the gap is closed. */
    overlap?: ReadonlySet<string>,
    /**
     * Known Gmail thread ids this mailbox currently has outside Inbox (archive, sent, …).
     * If Gmail's Inbox list still contains one, re-fetch it so a reply can re-inbox it.
     */
    staleInboxThreadIDs?: ReadonlySet<string>,
  ): Promise<{ mail: SyncedMail; catchUpTokens?: { inbox?: string; sent?: string } }> {
    const client = new GmailAPIClient(accessToken, { priority: Priority.background });
    const fresh: string[] = [];
    const seen = new Set<string>();
    const left: { inbox?: string; sent?: string } = {};
    const stopAt = overlap ?? knownThreadIDs;
    const lists = [
      { key: "inbox" as const, messages: false },
      { key: "sent" as const, messages: true },
    ];
    for (const list of lists) {
      let token = restart ? undefined : cursors?.[list.key];
      if (!restart && !token) continue;
      let unfinished: string | undefined;
      for (let page = 0; page < CATCH_UP_PAGES; page += 1) {
        let result;
        try {
          result = list.messages
            ? await client.messageThreadPage({ query: "in:sent", maxResults: CATCH_UP_PAGE, pageToken: token })
            : await client.threadPage({ labelIds: ["INBOX"], maxResults: CATCH_UP_PAGE, pageToken: token });
        } catch (error) {
          const staleToken =
            Boolean(token) &&
            error instanceof GmailAPIError &&
            error.status === 400 &&
            /page\s*token/i.test(error.message);
          if (!staleToken) throw error;
          token = undefined;
          unfinished = undefined;
          continue;
        }
        // An empty page that still has a next token is a Gmail glitch, not the end of the list.
        if (result.ids.length === 0 && result.nextPageToken) {
          token = result.nextPageToken;
          unfinished = token;
          continue;
        }
        const unknown = catchUpRefreshIDs(result.ids, knownThreadIDs, seen, list.key, staleInboxThreadIDs);
        for (const id of unknown) {
          seen.add(id);
          fresh.push(id);
        }
        const overlapped = result.ids.length === 0 || result.ids.every((id) => stopAt.has(id));
        if (overlapped || !result.nextPageToken) {
          unfinished = undefined;
          break;
        }
        token = result.nextPageToken;
        unfinished = token;
      }
      if (unfinished) left[list.key] = unfinished;
    }
    const mail = fresh.length === 0 ? { conversations: [], messages: {}, people: [] } : await this.hydrate(email, accessToken, fresh, "metadata", Priority.background);
    return { mail, ...(left.inbox || left.sent ? { catchUpTokens: left } : {}) };
  },

  /**
   * The next page of a mailbox, tab, or label, in Gmail's newest-first order.
   * `ids` is the whole page. Only threads we do not already have are fetched.
   * `onPage` runs before those fetches, so already-downloaded ids can be shown immediately.
   * `onThread` runs as each new thread arrives, in whichever order Gmail answers.
   */
  async pullOlder(
    email: string,
    accessToken: string,
    query: OlderQuery,
    knownThreadIDs: Set<string>,
    startToken: string | undefined,
    onThread?: (mail: SyncedMail, gmailThreadID: string) => void,
    onPage?: (ids: string[]) => void,
    priority: PriorityValue = Priority.interactive,
  ): Promise<{ mail: SyncedMail; ids: string[]; cursor?: string; exhausted: boolean }> {
    const client = new GmailAPIClient(accessToken, { priority });
    const page = await listMailboxPage(client, query, startToken);
    const fresh = page.ids.filter((id) => !knownThreadIDs.has(id));
    const cursor = page.nextPageToken ?? "";
    const exhausted = cursor === "";
    onPage?.(page.ids);
    if (fresh.length === 0) {
      return { mail: { conversations: [], messages: {}, people: [] }, ids: page.ids, cursor, exhausted };
    }
    const emit = onThread
      ? (thread: GmailThread) => {
          const mapped = mapThreads([thread], email, true);
          onThread(
            {
              conversations: mapped.conversations,
              messages: mapped.messages,
              people: mapped.people,
            },
            thread.id,
          );
        }
      : undefined;
    let threads: GmailThread[];
    try {
      threads = await fetchThreads(client, fresh, "metadata", undefined, emit);
    } catch (error) {
      threads = threadsOf(error);
      if (threads.length === 0) throw failureOf(error);
      const mapped = mapThreads(threads, email, true);
      return {
        mail: {
          conversations: mapped.conversations,
          messages: mapped.messages,
          people: mapped.people,
          ...(failedOf(error).length > 0 ? { failedThreadIDs: failedOf(error) } : {}),
        },
        ids: page.ids,
        exhausted: false,
      };
    }
    const mapped = mapThreads(threads, email, true);
    return {
      mail: { conversations: mapped.conversations, messages: mapped.messages, people: mapped.people },
      ids: page.ids,
      cursor,
      exhausted,
    };
  },

  async peekNewThreads(
    email: string,
    accessToken: string,
    knownThreadIDs: Set<string>,
    staleInboxThreadIDs?: ReadonlySet<string>,
  ): Promise<SyncedMail> {
    const client = new GmailAPIClient(accessToken);
    const orderedIDs: string[] = [];
    const seen = new Set<string>();
    const take = (page: { ids: string[] }) => {
      for (const id of page.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        orderedIDs.push(id);
      }
    };
    const inboxPage = await client.threadPage({ labelIds: ["INBOX"], maxResults: 20 });
    take(inboxPage);
    take(await client.messageThreadPage({ query: "in:sent", maxResults: 20 }));
    take(await client.threadPage({ labelIds: ["DRAFT"], maxResults: this.draftsLimit }));
    const inboxListed = new Set(inboxPage.ids);
    const fresh = orderedIDs.filter((id) => {
      if (!knownThreadIDs.has(id)) return true;
      return Boolean(staleInboxThreadIDs?.has(id)) && inboxListed.has(id);
    });
    if (fresh.length === 0) {
      return { conversations: [], messages: {}, people: [] };
    }
    return this.hydrate(email, accessToken, fresh);
  },

  /**
   * Drafts Gmail has that this mailbox does not. Walks the Draft label and
   * fetches up to `draftSyncCap` threads. Known threads are fetched again only
   * when `refreshKnown` says the local copy has no open draft.
   * `listedThreadIDs` is every Draft thread id this walk saw, in Gmail's order.
   */
  async pullUnknownDrafts(
    email: string,
    accessToken: string,
    knownThreadIDs: Set<string>,
    progress?: (done: number, total: number) => Promise<void> | void,
    refreshKnown?: (threadId: string) => boolean,
  ): Promise<{ mail: SyncedMail; listedThreadIDs: string[] }> {
    const client = new GmailAPIClient(accessToken, { priority: Priority.interactive });
    const listedThreadIDs: string[] = [];
    const fetchIds: string[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    let more = false;
    while (fetchIds.length < this.draftSyncCap) {
      const page = await client.threadPage({
        labelIds: ["DRAFT"],
        maxResults: 50,
        pageToken,
      });
      let capped = false;
      for (const id of page.ids) {
        if (!seen.has(id)) {
          seen.add(id);
          listedThreadIDs.push(id);
        }
        const known = knownThreadIDs.has(id);
        if (known && !refreshKnown?.(id)) continue;
        if (fetchIds.includes(id)) continue;
        if (fetchIds.length >= this.draftSyncCap) {
          capped = true;
          break;
        }
        fetchIds.push(id);
      }
      const next = page.nextPageToken;
      if (capped || !next || next === pageToken || page.ids.length === 0) {
        more = capped;
        break;
      }
      pageToken = next;
    }
    if (more) console.log(`[z8l] drafts: fetched ${fetchIds.length}, more remain`);
    if (fetchIds.length === 0) return { mail: { conversations: [], messages: {}, people: [] }, listedThreadIDs };
    const threads = await fetchThreads(client, fetchIds, "metadata", async (done) => {
      await progress?.(done, fetchIds.length);
    });
    const mapped = mapThreads(threads, email, true);
    return {
      mail: {
        conversations: mapped.conversations,
        messages: mapped.messages,
        people: mapped.people,
      },
      listedThreadIDs,
    };
  },
};

export type HydrateOptions = {
  /** Full fetches only: called with the text bodies before inline images are fetched. Skipped when there are none. */
  onBody?: (mail: SyncedMail) => Promise<void> | void;
  /** Full fetches only: return the words and HTML, and do not fetch inline images. */
  skipInlineImages?: boolean;
  /** Limiter job key so a click can join and promote this hydrate. */
  quotaKey?: string;
  /** Live priority; a join/promote updates this before the Gmail call is queued. */
  priorityRef?: { current: PriorityValue };
};

function threadsNeedCid(threads: GmailThread[]): boolean {
  return threads.some((thread) =>
    (thread.messages ?? []).some((gmail) => collectCidFetches(gmail.payload, gmail.id).length > 0),
  );
}

/** The cid pass swaps messages in these lists. A caller that keeps the first copy must not see that. */
function copyMessageLists<T>(messages: Record<string, T[]>): Record<string, T[]> {
  return Object.fromEntries(Object.entries(messages).map(([id, list]) => [id, [...list]]));
}

async function inlineCidAttachments(
  client: GmailAPIClient,
  threads: GmailThread[],
  mapped: MappedMail,
): Promise<void> {
  const jobs = threads.flatMap((thread) =>
    (thread.messages ?? []).flatMap((gmail) => collectCidFetches(gmail.payload, gmail.id)),
  );
  if (jobs.length === 0) return;
  const byMessage = new Map<string, Map<string, { mime: string; base64: string }>>();
  await mapPool(jobs, 4, async (job) => {
    try {
      const att = await client.attachment(job.gmailMessageID, job.attachmentId);
      if (!att?.data) return;
      const bytes = decodeBase64Url(att.data);
      if (bytes.length === 0 || bytes.length > MAX_FETCH_INLINE_BYTES) return;
      const dataUrl = { mime: job.mime, base64: bytes.toString("base64") };
      let cids = byMessage.get(job.gmailMessageID);
      if (!cids) {
        cids = new Map();
        byMessage.set(job.gmailMessageID, cids);
      }
      cids.set(job.cid, dataUrl);
      const local = job.cid.split("@")[0];
      if (local && !cids.has(local)) cids.set(local, dataUrl);
      if (job.filename && !cids.has(job.filename)) cids.set(job.filename, dataUrl);
    } catch {
      /* leave cid: unresolved */
    }
  });
  applyCidDataToMessages(mapped.messages, byMessage);
}

async function fetchThreads(
  client: GmailAPIClient,
  ids: string[],
  detail: GmailThreadDetail,
  progress?: (done: number) => Promise<void> | void,
  each?: (thread: GmailThread) => void,
): Promise<GmailThread[]> {
  const parallelism = detail === "metadata" ? 6 : 3;
  const threads: GmailThread[] = [];
  const failures: { id: string; error: unknown }[] = [];
  await mapPool(ids, Math.min(parallelism, ids.length), async (id) => {
    try {
      const thread = await client.thread(id, detail);
      threads.push(thread);
      each?.(thread);
      if (progress) await progress(threads.length);
    } catch (error) {
      // Keep fetching the rest: one poison thread should not cost the batch.
      failures.push({ id, error });
    }
  });
  if (failures.length > 0) {
    if (threads.length > 0) {
      throw new GmailPartialFetchError(failures[0]!.error, threads, failures.map((f) => f.id));
    }
    throw failures[0]!.error;
  }
  return threads;
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  let failed: unknown;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length && !failed) {
      const index = next;
      next += 1;
      try {
        await fn(items[index]!);
      } catch (error) {
        failed = error;
        return;
      }
    }
  });
  await Promise.all(workers);
  if (failed) throw failed;
}
