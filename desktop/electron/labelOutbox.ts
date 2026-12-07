import type { Clock } from "./gmailQuota.js";
import type { Conversation, InboxTab, Mailbox, MailCache } from "./types.js";

/**
 * Archive and Unarchive as a durable intent, not a fire-and-forget call.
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

export type IntentKind = "archive" | "unarchive";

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
  /** Where the thread was before the change, for rolling back if Gmail refuses for good. */
  prev: { mailbox: Mailbox; inboxTab: InboxTab | null };
  /** Gmail message ids we knew about. A new inbound message past these ends the override. */
  knownMessageIDs: string[];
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
  prev: { mailbox: Mailbox; inboxTab: InboxTab | null };
  knownMessageIDs: string[];
};

export class LabelOutbox {
  private intents = new Map<string, ArchiveIntent>();
  private inflight = new Set<string>();
  private seq = 0;

  constructor(
    private readonly storage: OutboxStorage,
    private readonly clock: Clock,
  ) {
    for (const intent of storage.load()) {
      if (!intent || typeof intent.threadID !== "string" || (intent.kind !== "archive" && intent.kind !== "unarchive")) continue;
      this.intents.set(intent.threadID, { ...intent, nextAttemptAt: 0 });
      this.seq = Math.max(this.seq, intent.seq ?? 0);
    }
  }

  get size(): number {
    return this.intents.size;
  }

  get(threadID: string): ArchiveIntent | undefined {
    return this.intents.get(threadID);
  }

  all(): ArchiveIntent[] {
    return [...this.intents.values()];
  }

  /**
   * Record the user's intent. The latest intent for a thread wins; an older one still waiting to be sent
   * is dropped, and its `prev` is kept so a final failure rolls back to where the thread really was.
   */
  enqueue(input: EnqueueInput): ArchiveIntent {
    const existing = this.intents.get(input.threadID);
    const unsent = existing && !existing.confirmedAt && !this.inflight.has(input.threadID);
    const now = this.clock.now();
    const intent: ArchiveIntent = {
      ...input,
      prev: unsent ? existing.prev : input.prev,
      knownMessageIDs: unsent ? existing.knownMessageIDs : input.knownMessageIDs,
      seq: ++this.seq,
      createdAt: now,
      attempts: 0,
      hardFailures: 0,
      nextAttemptAt: now,
    };
    this.intents.set(input.threadID, intent);
    this.save();
    return intent;
  }

  cancel(threadID: string): void {
    if (this.intents.delete(threadID)) this.save();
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
      .filter((i) => !i.confirmedAt && !this.inflight.has(i.threadID) && i.nextAttemptAt <= now)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, limit);
  }

  /** When the runner should wake next, or null when nothing is waiting. */
  nextWakeAt(): number | null {
    let next: number | null = null;
    for (const i of this.intents.values()) {
      if (this.inflight.has(i.threadID)) continue;
      const at = i.confirmedAt ? i.confirmedAt + CONFIRMED_TTL_MS : i.nextAttemptAt;
      if (next === null || at < next) next = at;
    }
    return next;
  }

  begin(intent: ArchiveIntent): void {
    this.inflight.add(intent.threadID);
  }

  /** Gmail accepted the write. Ignored if the thread has a newer intent. */
  succeeded(threadID: string, seq: number): void {
    this.inflight.delete(threadID);
    const current = this.intents.get(threadID);
    if (!current || current.seq !== seq) return;
    current.confirmedAt = this.clock.now();
    this.save();
  }

  /** The thread is gone from Gmail. Nothing to write and nothing to guard. */
  dropped(threadID: string, seq: number): void {
    this.inflight.delete(threadID);
    const current = this.intents.get(threadID);
    if (current && current.seq === seq) {
      this.intents.delete(threadID);
      this.save();
    }
  }

  /** A retryable failure. Returns "give-up" when the intent has run out of attempts. */
  failed(threadID: string, seq: number, kind: "offline" | "transient" | "auth", retryAfterMs?: number): "retry" | "give-up" | "stale" {
    this.inflight.delete(threadID);
    const current = this.intents.get(threadID);
    if (!current || current.seq !== seq) return "stale";
    const now = this.clock.now();
    current.attempts += 1;
    if (kind === "transient" || (kind === "auth" && current.attempts > 1)) current.hardFailures += 1;
    if (now - current.createdAt > MAX_PENDING_AGE_MS || current.hardFailures >= MAX_HARD_FAILURES) return "give-up";
    // An auth failure retries at once, with a fresh token; a second one in a row is treated as transient.
    const wait =
      kind === "auth" && current.attempts === 1
        ? 0
        : Math.max(retryAfterMs ?? 0, backoffMs(current.attempts, kind === "offline"));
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
   *  - archive: a thread Gmail still shows in the inbox stays archived, unless a new inbound message has
   *    arrived since (that one really does belong in the inbox).
   *  - unarchive: a thread still shown as archived goes back to the inbox.
   * Threads in Trash, Spam or Drafts are never touched. Returns the same object when nothing changes.
   */
  reconcile(cache: MailCache): MailCache {
    if (this.intents.size === 0) return cache;
    const byThread = new Map<string, ArchiveIntent>();
    for (const intent of this.intents.values()) {
      if (!cache.account || intent.account === cache.account.email) byThread.set(intent.threadID, intent);
    }
    if (byThread.size === 0) return cache;
    let changed = false;
    let released = false;
    const conversations = cache.conversations.map((conversation) => {
      const threadID = conversation.gmailThreadID;
      const intent = threadID ? byThread.get(threadID) : undefined;
      if (!intent || !threadID) return conversation;
      if (intent.confirmedAt && hasNewInboundMessage(cache, conversation, intent)) {
        this.intents.delete(threadID);
        released = true;
        return conversation;
      }
      const next = overrideConversation(conversation, intent);
      if (next !== conversation) changed = true;
      return next;
    });
    if (released) this.save();
    return changed ? { ...cache, conversations } : cache;
  }

  private save(): void {
    this.storage.save(this.all());
  }
}

function overrideConversation(conversation: Conversation, intent: ArchiveIntent): Conversation {
  if (intent.kind === "archive") {
    // "sent" is how a thread with no Inbox label reads when it has a sent message; it is still not archived.
    if (conversation.mailbox !== "inbox" && conversation.mailbox !== "sent") return conversation;
    return { ...conversation, mailbox: "archive", inboxTab: null };
  }
  if (conversation.mailbox !== "archive") return conversation;
  return { ...conversation, mailbox: "inbox", inboxTab: conversation.inboxTab ?? intent.prev.inboxTab ?? "primary" };
}

function hasNewInboundMessage(cache: MailCache, conversation: Conversation, intent: ArchiveIntent): boolean {
  if (intent.kind !== "archive") return false;
  const known = new Set(intent.knownMessageIDs);
  return (cache.messages[conversation.id] ?? []).some(
    (m) => Boolean(m.gmailMessageID) && !known.has(m.gmailMessageID as string) && !m.fromSelf && !m.isDraft,
  );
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
            this.outbox.cancel(expired.threadID);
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
        const current = this.outbox.get(intent.threadID);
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
