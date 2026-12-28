import { inboxTabFromCategoryLabel } from "./categoryLabels.js";
import { inboundMeta, isInboundMessage } from "./conversationFace.js";
import type { Clock } from "./gmailQuota.js";
import type { Conversation, InboxTab, Mailbox, MailCache, Message } from "./types.js";

/**
 * Label writes (archive, trash, spam, read/unread, user labels, star) as
 * durable intents, not fire-and-forget calls.
 *
 * The old path showed the change locally and handed it to a 40 ms batching window. Anything that went
 * wrong after that (a 401, a dropped connection, quitting, a sync that read the thread a moment before
 * the write) left the local cache and Gmail disagreeing, and nothing ever brought them back together.
 *
 * An intent is written to disk the moment it is made. A runner sends it with `threads.modify` (thread
 * level, so a message that arrived after the cache was read is archived too), retries with backoff,
 * and survives a restart. `reconcile` re-applies every live intent to any cache that sync, search,
 * paging or hydration hands back, so a stale Gmail read cannot put INBOX back while the write is pending
 * or has just landed.
 */

export type IntentKind =
  | "archive"
  | "unarchive"
  | "trash"
  | "untrash"
  | "spam"
  | "unspam"
  | "read"
  | "unread"
  | "labels"
  | "star"
  | "unstar"
  | "category"
  | "important"
  | "unimportant";

export const INTENT_KINDS: readonly IntentKind[] = [
  "archive", "unarchive", "trash", "untrash", "spam", "unspam",
  "read", "unread", "labels", "star", "unstar", "category", "important", "unimportant",
];

/**
 * Intents that fight over the same state replace each other; independent
 * ones (mark read + archive) coexist for one thread.
 */
export function intentGroup(kind: IntentKind): string {
  if (kind === "read" || kind === "unread") return "read";
  if (kind === "labels") return "labels";
  if (kind === "star" || kind === "unstar") return "star";
  if (kind === "category") return "category";
  if (kind === "important" || kind === "unimportant") return "important";
  return "mailbox";
}

export function intentKey(threadID: string, kind: IntentKind): string {
  return `${threadID}\0${intentGroup(kind)}`;
}

/** Gmail label delta for an intent (trash/untrash use their own endpoints). */
export function intentLabels(intent: Pick<ArchiveIntent, "kind" | "add" | "remove">): { add: string[]; remove: string[] } {
  switch (intent.kind) {
    case "archive": return { add: [], remove: ["INBOX"] };
    case "unarchive": return { add: ["INBOX"], remove: [] };
    case "spam": return { add: ["SPAM"], remove: ["INBOX"] };
    case "unspam": return { add: ["INBOX"], remove: ["SPAM"] };
    case "read": return { add: [], remove: ["UNREAD"] };
    case "unread": return { add: ["UNREAD"], remove: [] };
    case "star": return { add: ["STARRED"], remove: [] };
    case "unstar": return { add: [], remove: ["STARRED"] };
    case "important": return { add: ["IMPORTANT"], remove: [] };
    case "unimportant": return { add: [], remove: ["IMPORTANT"] };
    case "labels":
    case "category":
      return { add: intent.add ?? [], remove: intent.remove ?? [] };
    default: return { add: [], remove: [] };
  }
}

export type ArchiveIntent = {
  threadID: string;
  conversationID: string;
  kind: IntentKind;
  /** Account the intent belongs to. A different signed-in account never inherits it. */
  account: string;
  /** Bumped on every enqueue for the thread, so a late result for an older intent is ignored. */
  seq: number;
  createdAt: number;
  /** Attempts so far, for backoff. */
  attempts: number;
  /** Attempts that reached Gmail and were refused (5xx, 429). Offline attempts do not count. */
  hardFailures: number;
  nextAttemptAt: number;
  /** Set once Gmail accepted the write. The intent then only guards against stale reads. */
  confirmedAt?: number;
  /** User-label delta for kind "labels". */
  add?: string[];
  remove?: string[];
  /** Where the thread was before the change, for rolling back if Gmail refuses for good. */
  prev: {
    mailbox: Mailbox;
    inboxTab: InboxTab | null;
    unread?: boolean;
    userLabelIDs?: string[];
    starred?: boolean;
    important?: boolean;
  };
  /** Gmail message ids we knew about. A new inbound message past these ends the override. */
  knownMessageIDs: string[];
  /** Inbound (non-self, non-draft) count at enqueue. Survives message spill. */
  knownInboundCount?: number;
  /** Newest inbound Gmail message id at enqueue. */
  knownLatestInboundID?: string;
  /** Thread message count at enqueue, including own sends and drafts. */
  knownMessageCount?: number;
  /** `conversation.lastMessageAt` at enqueue. */
  knownLastMessageAt?: string;
};

export type OutboxStorage = {
  load(): ArchiveIntent[];
  save(intents: ArchiveIntent[]): void;
};

/** How long a confirmed intent keeps overriding stale reads. Covers a sync request that was already in flight. */
export const CONFIRMED_TTL_MS = 90_000;
/** A pending intent older than this stops retrying and is reported as failed. */
export const MAX_PENDING_AGE_MS = 7 * 24 * 60 * 60_000;
/** Refused-by-Gmail attempts before giving up. Offline attempts never count. */
export const MAX_HARD_FAILURES = 8;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const OFFLINE_BACKOFF_MAX_MS = 20_000;
/** A server Retry-After beyond this is not honored literally; the intent would park for hours. */
export const MAX_RETRY_AFTER_MS = 15 * 60_000;

export function backoffMs(attempt: number, offline: boolean): number {
  const cap = offline ? OFFLINE_BACKOFF_MAX_MS : BACKOFF_MAX_MS;
  return Math.min(cap, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

export type FailureKind =
  /** Token rejected. Refresh and try again at once. */
  | "auth"
  /** The thread no longer exists. Nothing to do. */
  | "gone"
  /** Could not reach Gmail, or sign-in is needed. Keep the intent and try later. */
  | "offline"
  /** Gmail refused for now (5xx, rate limit). Retry with backoff, up to a limit. */
  | "transient"
  /** Gmail refused for good (bad request, no permission). Roll back and tell the user. */
  | "permanent";

/** Sort a thrown error into what the runner should do. Duck-typed so it needs no Electron imports. */
export function classifyFailure(error: unknown): { kind: FailureKind; retryAfterMs?: number; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const e = error as { status?: unknown; name?: unknown; retryAfterMs?: unknown; isQuotaExceeded?: unknown } | null;
  const status = typeof e?.status === "number" ? e.status : 0;
  if (e?.name === "GmailAPIError" || status > 0) {
    const retryAfterMs = typeof e?.retryAfterMs === "number" ? e.retryAfterMs : undefined;
    if (status === 401) return { kind: "auth", message };
    if (status === 404) return { kind: "gone", message };
    if (status === 408 || status === 429 || status >= 500 || e?.isQuotaExceeded === true) {
      return { kind: "transient", retryAfterMs, message };
    }
    // 403 that is a rate limit is flagged by the client; any other 4xx will not get better by retrying.
    return { kind: "permanent", message };
  }
  // Token refresh failed or nobody is signed in. The user can sign in again; keep the intent.
  if (e?.name === "GoogleAuthError") return { kind: "offline", message };
  // fetch failed, ECONNRESET, timeouts, DNS: not signed, not refused. Wait for the network.
  return { kind: "offline", message };
}

export function memoryStorage(initial: ArchiveIntent[] = []): OutboxStorage & { saved: ArchiveIntent[][] } {
  let current = initial.map((i) => ({ ...i }));
  const saved: ArchiveIntent[][] = [];
  return {
    saved,
    load: () => current.map((i) => ({ ...i })),
    save: (intents) => {
      current = intents.map((i) => ({ ...i }));
      saved.push(current.map((i) => ({ ...i })));
    },
  };
}

export type EnqueueInput = {
  threadID: string;
  conversationID: string;
  kind: IntentKind;
  account: string;
  add?: string[];
  remove?: string[];
  prev: ArchiveIntent["prev"];
  knownMessageIDs: string[];
  knownInboundCount?: number;
  knownLatestInboundID?: string;
  knownMessageCount?: number;
  knownLastMessageAt?: string;
};

/** Snapshot of a thread at archive time, so reconcile can see a later reply after spill. */
export function knownFromMessages(
  messages: readonly Pick<Message, "gmailMessageID" | "fromSelf" | "isDraft">[],
  lastMessageAt?: string,
): Pick<
  EnqueueInput,
  "knownMessageIDs" | "knownInboundCount" | "knownLatestInboundID" | "knownMessageCount" | "knownLastMessageAt"
> {
  const inbound = inboundMeta(messages);
  return {
    knownMessageIDs: messages.map((message) => message.gmailMessageID).filter((id): id is string => Boolean(id)),
    knownInboundCount: inbound.inboundCount,
    knownLatestInboundID: inbound.latestInboundMessageID,
    knownMessageCount: messages.length,
    knownLastMessageAt: lastMessageAt,
  };
}

export class LabelOutbox {
  private intents = new Map<string, ArchiveIntent>();
  /** key -> seqs currently being sent. Settlement must only release its own seq. */
  private inflight = new Map<string, Set<number>>();
  private seq = 0;

  constructor(
    private readonly storage: OutboxStorage,
    private readonly clock: Clock,
    /** Observer for every newly recorded intent (device-sync op-log). Not called for intents restored from disk. */
    private readonly onEnqueue?: (intent: ArchiveIntent) => void,
  ) {
    for (const intent of storage.load()) {
      if (!intent || typeof intent.threadID !== "string" || !INTENT_KINDS.includes(intent.kind)) continue;
      this.intents.set(intentKey(intent.threadID, intent.kind), { ...intent, nextAttemptAt: 0 });
      this.seq = Math.max(this.seq, intent.seq ?? 0);
    }
  }

  get size(): number {
    return this.intents.size;
  }

  get(threadID: string, kind?: IntentKind): ArchiveIntent | undefined {
    if (kind) return this.intents.get(intentKey(threadID, kind));
    return this.all().find((i) => i.threadID === threadID);
  }

  private bySeq(threadID: string, seq: number): ArchiveIntent | undefined {
    return this.all().find((i) => i.threadID === threadID && i.seq === seq);
  }

  private keyOf(intent: ArchiveIntent): string {
    return intentKey(intent.threadID, intent.kind);
  }

  all(): ArchiveIntent[] {
    return [...this.intents.values()];
  }

  /**
   * Record the user's intent. The latest intent for a thread wins; an older one still waiting to be sent
   * is dropped, and its `prev` is kept so a final failure rolls back to where the thread really was.
   */
  enqueue(input: EnqueueInput): ArchiveIntent {
    const key = intentKey(input.threadID, input.kind);
    const existing = this.intents.get(key);
    const unsent = existing && !existing.confirmedAt && !this.inflight.has(key);
    const now = this.clock.now();
    const intent: ArchiveIntent = {
      ...input,
      // Archive<->unarchive keeps the original prev for rollback; trash/untrash
      // prev carries the restore target, so a kind change must take the new one.
      prev:
        unsent && existing.kind !== input.kind && (input.kind === "untrash" || input.kind === "trash")
          ? input.prev
          : unsent
            ? existing.prev
            : input.prev,
      knownMessageIDs: unsent ? existing.knownMessageIDs : input.knownMessageIDs,
      knownInboundCount: unsent ? existing.knownInboundCount : input.knownInboundCount,
      knownLatestInboundID: unsent ? existing.knownLatestInboundID : input.knownLatestInboundID,
      knownMessageCount: unsent ? existing.knownMessageCount : input.knownMessageCount,
      knownLastMessageAt: unsent ? existing.knownLastMessageAt : input.knownLastMessageAt,
      seq: ++this.seq,
      createdAt: now,
      attempts: 0,
      hardFailures: 0,
      nextAttemptAt: now,
    };
    if (input.kind === "labels" && existing && !existing.confirmedAt) {
      // Merge label deltas instead of replacing: add A, then remove B
      // before either sends must not lose A (a crash made that permanent).
      const oldAdd = new Set(existing.add ?? []);
      const oldRemove = new Set(existing.remove ?? []);
      const newAdd = new Set(input.add ?? []);
      const newRemove = new Set(input.remove ?? []);
      intent.add = [...new Set([...oldAdd].filter((id) => !newRemove.has(id)).concat([...newAdd].filter((id) => !oldRemove.has(id))))];
      intent.remove = [...new Set([...oldRemove].filter((id) => !newAdd.has(id)).concat([...newRemove].filter((id) => !oldAdd.has(id))))];
      if (intent.add.length === 0) intent.add = undefined;
      if (intent.remove.length === 0) intent.remove = undefined;
    }
    this.intents.set(key, intent);
    this.save();
    this.onEnqueue?.(intent);
    return intent;
  }

  cancel(threadID: string, kind?: IntentKind): void {
    let changed = false;
    for (const [key, intent] of this.intents) {
      if (intent.threadID !== threadID) continue;
      if (kind && intentGroup(intent.kind) !== intentGroup(kind)) continue;
      this.intents.delete(key);
      changed = true;
    }
    if (changed) this.save();
  }

  clear(): void {
    this.intents.clear();
    this.inflight.clear();
    this.save();
  }

  /** Intents ready to send now, oldest first. Ones already in flight or confirmed are skipped. */
  due(limit = Infinity): ArchiveIntent[] {
    const now = this.clock.now();
    return this.all()
      .filter((i) => !i.confirmedAt && !this.inflight.has(this.keyOf(i)) && i.nextAttemptAt <= now)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, limit);
  }

  /** When the runner should wake next, or null when nothing is waiting. */
  nextWakeAt(): number | null {
    let next: number | null = null;
    for (const i of this.intents.values()) {
      if (this.inflight.has(this.keyOf(i))) continue;
      const at = i.confirmedAt ? i.confirmedAt + CONFIRMED_TTL_MS : i.nextAttemptAt;
      if (next === null || at < next) next = at;
    }
    return next;
  }

  begin(intent: ArchiveIntent): void {
    const key = this.keyOf(intent);
    const seqs = this.inflight.get(key) ?? new Set<number>();
    seqs.add(intent.seq);
    this.inflight.set(key, seqs);
  }

  /** Release a claim taken by begin() without settling (batcher owns the write). */
  release(intent: ArchiveIntent): void {
    this.releaseSeq(intent.threadID, intent.kind, intent.seq);
  }

  /**
   * Release only this seq's inflight claim. A stale settlement (an older
   * intent replaced by a newer one in the same group) used to delete the
   * newer intent's claim via a fallback "archive" key, letting the runner
   * and batcher double-send it.
   */
  private releaseSeq(threadID: string, kind: IntentKind | undefined, seq: number): void {
    for (const [key, seqs] of this.inflight) {
      if (!key.startsWith(`${threadID}\0`)) continue;
      if (kind && key !== intentKey(threadID, kind)) continue;
      if (seqs.delete(seq) && seqs.size === 0) this.inflight.delete(key);
    }
  }

  /** Gmail accepted the write. Ignored if the thread has a newer intent. */
  succeeded(threadID: string, seq: number): void {
    const current = this.bySeq(threadID, seq);
    this.releaseSeq(threadID, current?.kind, seq);
    if (!current) return;
    current.confirmedAt = this.clock.now();
    this.save();
  }

  /** The thread is gone from Gmail. Nothing to write and nothing to guard. */
  dropped(threadID: string, seq: number): void {
    const current = this.bySeq(threadID, seq);
    this.releaseSeq(threadID, current?.kind, seq);
    if (current) {
      this.intents.delete(this.keyOf(current));
      this.save();
    }
  }

  /** A retryable failure. Returns "give-up" when the intent has run out of attempts. */
  failed(threadID: string, seq: number, kind: "offline" | "transient" | "auth", retryAfterMs?: number): "retry" | "give-up" | "stale" {
    const current = this.bySeq(threadID, seq);
    this.releaseSeq(threadID, current?.kind, seq);
    if (!current) return "stale";
    const now = this.clock.now();
    current.attempts += 1;
    if (kind === "transient" || (kind === "auth" && current.attempts > 1)) current.hardFailures += 1;
    if (now - current.createdAt > MAX_PENDING_AGE_MS || current.hardFailures >= MAX_HARD_FAILURES) return "give-up";
    // An auth failure retries at once, with a fresh token; a second one in a row is treated as transient.
    const retryAfter = Number.isFinite(retryAfterMs) ? Math.min(Math.max(retryAfterMs ?? 0, 0), MAX_RETRY_AFTER_MS) : 0;
    const wait =
      kind === "auth" && current.attempts === 1
        ? 0
        : Math.max(retryAfter, backoffMs(current.attempts, kind === "offline"));
    current.nextAttemptAt = now + wait;
    this.save();
    return "retry";
  }

  /** The network is back (a sync worked, or the app woke). Do not wait out a long backoff. */
  retryNow(): void {
    const now = this.clock.now();
    let changed = false;
    for (const i of this.intents.values()) {
      if (!i.confirmedAt && i.nextAttemptAt > now) {
        i.nextAttemptAt = now;
        changed = true;
      }
    }
    if (changed) this.save();
  }

  /** Drop confirmed intents past their guard window. Returns pending ones that outlived MAX_PENDING_AGE_MS. */
  prune(): ArchiveIntent[] {
    const now = this.clock.now();
    let changed = false;
    const expired: ArchiveIntent[] = [];
    for (const [id, i] of this.intents) {
      if (i.confirmedAt && now - i.confirmedAt > CONFIRMED_TTL_MS) {
        this.intents.delete(id);
        changed = true;
      } else if (!i.confirmedAt && !this.inflight.has(id) && now - i.createdAt > MAX_PENDING_AGE_MS) {
        expired.push(i);
      }
    }
    if (changed) this.save();
    return expired;
  }

  /**
   * Put every live intent back over a cache that was just built from Gmail (or anything else), so a
   * read that started before the write cannot undo it.
   *  - archive / trash: a thread Gmail still shows in the previous mailbox stays there, unless a new
   *    inbound message has arrived since (that one really does belong in the inbox). Pending and
   *    confirmed intents both release in that case, so a later cache write after the thread spills
   *    cannot re-archive or re-trash it.
   *  - unarchive: a thread still shown as archived goes back to the inbox.
   * Spam and Drafts are never overridden by an archive intent. Returns the same object when nothing changes.
   */
  reconcile(cache: MailCache): MailCache {
    if (this.intents.size === 0) return cache;
    const byThread = new Map<string, ArchiveIntent[]>();
    for (const intent of this.intents.values()) {
      if (!cache.account || intent.account === cache.account.email) {
        const list = byThread.get(intent.threadID) ?? [];
        list.push(intent);
        byThread.set(intent.threadID, list);
      }
    }
    if (byThread.size === 0) return cache;
    let changed = false;
    let released = false;
    let messages = cache.messages;
    let messagesChanged = false;
    const selfEmail = cache.account?.email;
    const conversations = cache.conversations.map((conversation) => {
      const threadID = conversation.gmailThreadID;
      const intents = threadID ? byThread.get(threadID) : undefined;
      if (!intents || !threadID) return conversation;
      let next = conversation;
      for (const intent of intents) {
        if (hasNewInboundMessage(cache, next, intent)) {
          this.intents.delete(this.keyOf(intent));
          released = true;
          continue;
        }
        next = overrideConversation(next, intent);
        if (intent.kind === "read" || intent.kind === "unread") {
          const list = messages[next.id];
          if (list) {
            const patched = applyReadIntent(list, intent.kind === "unread", selfEmail);
            if (patched !== list) {
              if (!messagesChanged) messages = { ...messages };
              messages[next.id] = patched;
              messagesChanged = true;
            }
          }
        }
      }
      if (next !== conversation) changed = true;
      return next;
    });
    if (released) this.save();
    if (!changed && !messagesChanged) return cache;
    return {
      ...cache,
      conversations: changed ? conversations : cache.conversations,
      messages: messagesChanged ? messages : cache.messages,
    };
  }

  private save(): void {
    this.storage.save(this.all());
  }
}

function applyReadIntent(list: Message[], unread: boolean, selfEmail?: string): Message[] {
  const self = selfEmail?.trim().toLowerCase() ?? "";
  let changed = false;
  const next = list.map((message) => {
    const own = message.fromSelf === true || (self !== "" && message.from.trim().toLowerCase() === self);
    const target = unread && !message.isDraft && !own;
    if (Boolean(message.unread) === target) return message;
    changed = true;
    return { ...message, unread: target };
  });
  return changed ? next : list;
}

function overrideConversation(conversation: Conversation, intent: ArchiveIntent): Conversation {
  switch (intent.kind) {
    case "archive":
      // "sent" is how a thread with no Inbox label reads when it has a sent message; it is still not archived.
      if (conversation.mailbox !== "inbox" && conversation.mailbox !== "sent") return conversation;
      return { ...conversation, mailbox: "archive", inboxTab: null };
    case "unarchive":
      if (conversation.mailbox !== "archive") return conversation;
      return { ...conversation, mailbox: "inbox", inboxTab: conversation.inboxTab ?? intent.prev.inboxTab ?? "primary" };
    case "trash":
      return conversation.mailbox === "trash" ? conversation : { ...conversation, mailbox: "trash", inboxTab: null };
    case "untrash":
      if (conversation.mailbox !== "trash") return conversation;
      return { ...conversation, mailbox: intent.prev.mailbox, inboxTab: intent.prev.inboxTab };
    case "spam":
      return conversation.mailbox === "spam" ? conversation : { ...conversation, mailbox: "spam", inboxTab: null };
    case "unspam":
      if (conversation.mailbox !== "spam") return conversation;
      return { ...conversation, mailbox: "inbox", inboxTab: conversation.inboxTab ?? intent.prev.inboxTab ?? "primary" };
    case "read":
      return conversation.unread ? { ...conversation, unread: false } : conversation;
    case "unread":
      return conversation.unread ? conversation : { ...conversation, unread: true };
    case "star":
      return conversation.starred ? conversation : { ...conversation, starred: true };
    case "unstar":
      return conversation.starred ? { ...conversation, starred: false } : conversation;
    case "important":
      return conversation.important ? conversation : { ...conversation, important: true };
    case "unimportant":
      return conversation.important ? { ...conversation, important: false } : conversation;
    case "category": {
      const tab = (intent.add ?? []).map(inboxTabFromCategoryLabel).find((value) => value !== null) ?? null;
      if (!tab || conversation.inboxTab === tab) return conversation;
      return { ...conversation, inboxTab: tab };
    }
    case "labels": {
      const current = conversation.userLabelIDs ?? [];
      const next = [
        ...current.filter((id) => !(intent.remove ?? []).includes(id)),
        ...(intent.add ?? []).filter((id) => !current.includes(id)),
      ];
      return next.length === current.length && next.every((id, i) => id === current[i])
        ? conversation
        : { ...conversation, userLabelIDs: next };
    }
  }
}

function hasNewInboundMessage(cache: MailCache, conversation: Conversation, intent: ArchiveIntent): boolean {
  // Archive/trash release as before. Read and spam also release: a reply
  // that arrived after the click was never seen, so it must not be
  // marked read or filed as spam by an intent that predates it.
  if (intent.kind !== "archive" && intent.kind !== "trash" && intent.kind !== "read" && intent.kind !== "spam") return false;
  const known = new Set(intent.knownMessageIDs);
  const live = cache.messages[conversation.id];
  if (live?.some((message) => isInboundMessage(message) && !known.has(message.gmailMessageID as string))) {
    return true;
  }
  // Messages often leave memory (`spillColdMessages`). The conversation row still
  // carries the inbound id/count stamped before the spill, and a Gmail upsert
  // updates those fields even when this write did not include the bodies.
  const latest = conversation.latestInboundMessageID;
  if (known.size > 0 && latest && !known.has(latest)) return true;
  if (
    typeof conversation.inboundCount === "number" &&
    typeof intent.knownInboundCount === "number" &&
    conversation.inboundCount > intent.knownInboundCount
  ) {
    return true;
  }
  return false;
}

export type OutboxRunnerDeps = {
  /** Send the label change to Gmail. Throws on failure. Must be idempotent. */
  send(intent: ArchiveIntent, attempt: { forceRefresh: boolean }): Promise<void>;
  /** Out of attempts, or refused for good. The caller rolls the thread back and tells the user. */
  onGaveUp(intent: ArchiveIntent, message: string): void;
  /** An intent was confirmed or dropped, so the cache may need re-checking or persisting. */
  onSettled?(intent: ArchiveIntent): void;
  clock: Clock;
  concurrency?: number;
};

/**
 * Sends due intents, at most `concurrency` at a time. `tick()` does everything that is due now and
 * returns; the owner calls it again at `nextWakeAt()`. Re-entrant calls fold into the running one.
 */
export class OutboxRunner {
  private ticking: Promise<void> | null = null;
  private again = false;
  /** Set when the last send failed with a token problem, so the next send forces a refresh. */
  private forceRefresh = false;

  constructor(
    private readonly outbox: LabelOutbox,
    private readonly deps: OutboxRunnerDeps,
  ) {}

  tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      try {
        do {
          this.again = false;
          for (const expired of this.outbox.prune()) {
            this.outbox.cancel(expired.threadID, expired.kind);
            this.deps.onGaveUp(expired, "Gmail stayed unreachable for a week");
          }
          for (;;) {
            const batch = this.outbox.due(this.deps.concurrency ?? 4);
            if (batch.length === 0) break;
            await Promise.all(batch.map((intent) => this.run(intent)));
          }
        } while (this.again);
      } finally {
        this.ticking = null;
      }
    })();
    return this.ticking;
  }

  private async run(intent: ArchiveIntent): Promise<void> {
    const live = this.outbox.get(intent.threadID, intent.kind);
    if (!live || live.seq !== intent.seq) return;
    this.outbox.begin(intent);
    const forceRefresh = this.forceRefresh;
    this.forceRefresh = false;
    try {
      await this.deps.send(intent, { forceRefresh });
      this.outbox.succeeded(intent.threadID, intent.seq);
      this.deps.onSettled?.(intent);
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.kind === "gone") {
        this.outbox.dropped(intent.threadID, intent.seq);
        this.deps.onSettled?.(intent);
        return;
      }
      if (failure.kind === "permanent") {
        const current = this.outbox.get(intent.threadID, intent.kind);
        this.outbox.dropped(intent.threadID, intent.seq);
        if (current && current.seq === intent.seq) this.deps.onGaveUp(intent, failure.message);
        return;
      }
      if (failure.kind === "auth") this.forceRefresh = true;
      const verdict = this.outbox.failed(intent.threadID, intent.seq, failure.kind, failure.retryAfterMs);
      if (verdict === "give-up") {
        this.outbox.dropped(intent.threadID, intent.seq);
        this.deps.onGaveUp(intent, failure.message);
      }
    }
  }
}
