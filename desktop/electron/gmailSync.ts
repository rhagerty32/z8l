import { Priority, type PriorityValue } from "./gmailQuota.js";
import { type OlderQuery } from "./olderMail.js";
import { decodeBase64Url } from "./pkce.js";
import { changedThreadIDs, type WriteEchoes } from "./historyEchoes.js";
import { GmailAPIClient, GmailAPIError, GmailHistoryTooLargeError, type GmailHistoryRecord, type GmailThread, type GmailThreadDetail } from "./gmailApi.js";
import {
  applyCidDataToMessages,
  collectCidFetches,
  mapThreads,
  stableUuid,
  type MappedMail,
} from "./gmailMap.js";
import type { SyncedDelta, SyncedMail } from "./types.js";

const MAX_FETCH_INLINE_BYTES = 2_000_000;
/**
 * A delta touching more threads than a full sync fetches is not worth replaying.
 * Past this we fall back to the (bounded) full sync instead of fetching thread by thread.
 */
export const MAX_DELTA_THREADS = 120;

export class GmailSyncError extends Error {
  constructor(readonly kind: "historyExpired") {
    super(kind);
    this.name = "GmailSyncError";
  }
}

export class GmailPartialFetchError extends Error {
  constructor(
    readonly failure: unknown,
    readonly threads: GmailThread[],
  ) {
    super(failure instanceof Error ? failure.message : String(failure));
    this.name = "GmailPartialFetchError";
  }
}

function failureOf(error: unknown): unknown {
  return error instanceof GmailPartialFetchError ? error.failure : error;
}

function threadsOf(error: unknown): GmailThread[] {
  return error instanceof GmailPartialFetchError ? error.threads : [];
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
    const client = new GmailAPIClient(accessToken, { priority });
    let threads: GmailThread[];
    try {
      threads = await fetchThreads(client, threadIDs, detail);
    } catch (error) {
      threads = threadsOf(error);
      if (threads.length === 0) throw failureOf(error);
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
    const sentPageTask = client.threadPage({ labelIds: ["SENT"], maxResults: this.sentLimit });
    const draftsPageTask = client.threadPage({ labelIds: ["DRAFT"], maxResults: this.draftsLimit });
    const trashPageTask = client.threadPage({ labelIds: ["TRASH"], maxResults: this.trashLimit });
    const spamPageTask = client.threadPage({ labelIds: ["SPAM"], maxResults: this.spamLimit });

    const orderedIDs: string[] = [];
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
        if (onInbox && inboxThreads.length > 0) {
          const mapped = mapThreads(inboxThreads, email, true);
          await onInbox({
            conversations: mapped.conversations,
            messages: mapped.messages,
            people: mapped.people,
          });
        }
        throw failureOf(error);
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
        if (onInbox && (inboxThreads.length > 0 || restThreads.length > 0)) {
          const mapped = mapThreads([...inboxThreads, ...restThreads], email, true);
          await onInbox({
            conversations: mapped.conversations,
            messages: mapped.messages,
            people: mapped.people,
          });
        }
        throw failureOf(error);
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
    };
  },

  async pullChanges(
    email: string,
    accessToken: string,
    startHistoryId: string,
    options: { echoes?: WriteEchoes } = {},
  ): Promise<SyncedDelta> {
    const client = new GmailAPIClient(accessToken);
    let records: GmailHistoryRecord[];
    let historyID: string;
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

    const orderedIDs = changedThreadIDs(records, options.echoes);

    if (orderedIDs.length > MAX_DELTA_THREADS) {
      throw new GmailSyncError("historyExpired");
    }

    if (orderedIDs.length === 0) {
      return {
        conversations: [],
        messages: {},
        people: [],
        removedConversationIDs: [],
        historyID,
      };
    }

    const found: GmailThread[] = [];
    const missing: string[] = [];
    await mapPool(orderedIDs, 4, async (id) => {
      const thread = await client.threadIfExists(id, "metadata");
      if (thread) found.push(thread);
      else missing.push(id);
    });

    const mapped = mapThreads(found, email, true);
    const removedIDs = missing.map((id) => stableUuid("thread", email, id));
    return {
      conversations: mapped.conversations,
      messages: mapped.messages,
      people: mapped.people,
      removedConversationIDs: [...new Set(removedIDs)],
      historyID,
    };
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
    const page = await client.threadPage({
      labelIds: query.labelIds,
      query: query.query,
      maxResults: query.pageSize,
      pageToken: startToken,
    });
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
        mail: { conversations: mapped.conversations, messages: mapped.messages, people: mapped.people },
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

  async peekNewThreads(email: string, accessToken: string, knownThreadIDs: Set<string>): Promise<SyncedMail> {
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
    take(await client.threadPage({ labelIds: ["INBOX"], maxResults: 20 }));
    take(await client.threadPage({ labelIds: ["SENT"], maxResults: 8 }));
    take(await client.threadPage({ labelIds: ["DRAFT"], maxResults: this.draftsLimit }));
    const fresh = orderedIDs.filter((id) => !knownThreadIDs.has(id));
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
  try {
    await mapPool(ids, Math.min(parallelism, ids.length), async (id) => {
      const thread = await client.thread(id, detail);
      threads.push(thread);
      each?.(thread);
      if (progress) await progress(threads.length);
    });
  } catch (error) {
    if (threads.length > 0) throw new GmailPartialFetchError(error, threads);
    throw error;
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
