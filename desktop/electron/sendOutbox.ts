import fs from "node:fs";
import path from "node:path";
import type { QueuedSendRecord, SendMailPayload, SendMailResult, SendResultEvent } from "./types.js";

/**
 * Durable undo-send queue, owned by the main process.
 *
 * The renderer used to hold the 5s undo window in a setTimeout and clear the
 * draft before enqueueing, so quit/crash/reload inside the window lost the
 * send and the draft text. Now the payload is persisted here (fsynced)
 * before the renderer clears anything; the deadline timer lives here too.
 * Quit flushes queued sends immediately, relaunch completes whatever is
 * still queued, and a record caught in `sending` by a crash becomes a
 * failed/ambiguous record for draft restore instead of a blind resend.
 * Offline failures (the request provably never reached Gmail) stay queued
 * with a retry timer — the foundation of an offline send queue.
 *
 * Exactly-once shape: a record is persisted as `sending` before the
 * transport call, and deleted (persisted) only after it lands. Every crash
 * point therefore resolves to one of: still `queued` (send it), `sending`
 * (ambiguous — never resend, restore the draft with a warning), `failed`
 * (restore the draft), or gone (it sent). Fault-injection coverage for each
 * point lives in sendOutboxFaults.test.ts; stage timings in
 * scripts/bench-send.mjs.
 */

export type SendOutboxStorage = {
  load(): QueuedSendRecord[];
  /** Synchronous and durable: enqueue is not confirmed until this returns. */
  save(records: QueuedSendRecord[]): void;
};

export type SendOutboxDeps = {
  send: (payload: SendMailPayload) => Promise<SendMailResult>;
  onResult: (event: SendResultEvent) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Base offline-retry delay; doubles per attempt up to the cap. */
  offlineRetryMs?: number;
  /** Jitter source in [0, 1); injectable so tests are deterministic. */
  random?: () => number;
  /** Max conversations flushed at once by flushAll/recover. Default 4. */
  flushConcurrency?: number;
  /** Instrumentation sink; defaults to Z8L_SEND_LOG=1 console lines. */
  log?: (line: string) => void;
  /**
   * Local-only aggregate stats sink (Stats for nerds). Events carry no
   * addresses or content; a throwing sink must never break sending.
   */
  onStats?: (event: SendStatsEvent) => void;
};

export type SendStatsEvent =
  | { kind: "enqueued" }
  | { kind: "undone" }
  | { kind: "sent"; bufferMs: number; transportMs: number; attempts: number }
  | { kind: "failed" }
  | { kind: "offline" };

/**
 * Offline retry: 5s, 10s, 20s, 40s, then capped at 60s, with downward-only
 * jitter (0.75–1.0x) so retries from several queued sends decorrelate
 * without ever waiting longer than the nominal delay. The old fixed 30s
 * meant up to 30s of extra latency after reconnecting; the first retry now
 * lands within 5s, and a long outage still backs off to one attempt a
 * minute. Attempts are unbounded on purpose: an offline failure provably
 * never reached Gmail, so retrying cannot duplicate, and giving up would
 * lose mail the user already committed to sending.
 */
const OFFLINE_RETRY_BASE_MS = 5_000;
const OFFLINE_RETRY_CAP_MS = 60_000;
const FLUSH_CONCURRENCY = 4;
/** Best-effort persist retries (see persistBestEffort): 1s doubling to 30s. */
const PERSIST_RETRY_MAX = 10;

export function offlineRetryDelayMs(
  attempts: number,
  baseMs: number = OFFLINE_RETRY_BASE_MS,
  random: () => number = Math.random,
): number {
  const cap = Math.max(OFFLINE_RETRY_CAP_MS, baseMs);
  const nominal = Math.min(cap, baseMs * 2 ** Math.max(0, attempts - 1));
  return Math.round(nominal * (0.75 + 0.25 * Math.min(1, Math.max(0, random()))));
}

/**
 * Timestamped send-pipeline log, gated on Z8L_SEND_LOG=1 so it costs a
 * boolean check when off. One line per stage, `key=value` throughout, so a
 * terminal capture greps cleanly by id or stage:
 *   [z8l-send] t=2026-12-29T22:00:00.000Z stage=attempt.transport id=m1 attempts=1
 * The renderer emits the same shape from src/sendLog.ts.
 */
export function sendLogEnabled(): boolean {
  return process.env.Z8L_SEND_LOG === "1";
}

export function formatSendLog(stage: string, fields: Record<string, string | number | boolean | undefined>): string {
  const parts = [`[z8l-send] t=${new Date().toISOString()} stage=${stage}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) parts.push(`${key}=${value}`);
  }
  return parts.join(" ");
}

export function sendLog(stage: string, fields: Record<string, string | number | boolean | undefined> = {}): void {
  if (sendLogEnabled()) console.log(formatSendLog(stage, fields));
}

/**
 * True only when the request provably never reached Gmail (DNS/offline), so
 * retrying cannot duplicate. A generic dropped connection is ambiguous and
 * must not auto-retry; see gmailQuota.isIdempotentGmailRequest.
 */
export function isOfflineSendError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  // Connection-refused/unreachable also prove the request never reached
  // Gmail. Timeouts and 5xx do not, and stay ambiguous.
  return /ENOTFOUND|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED|ERR_ADDRESS_UNREACHABLE|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|getaddrinfo|network is unreachable|not connected to (the )?internet/i.test(
    message,
  );
}

/**
 * Coerce a persisted row into a record the queue can act on. A row whose
 * state is unrecognizable may have been mid-send when it was written, so it
 * becomes failed/ambiguous (draft restore, never a blind resend) rather
 * than sitting in the queue forever, uncancellable and unsendable.
 */
function normalizeRecord(raw: QueuedSendRecord, now: number): QueuedSendRecord | null {
  const payload = raw?.payload;
  const id = payload?.optimisticMessage?.id ?? raw?.id;
  if (!id || typeof id !== "string" || !payload) return null;
  const state = raw.state === "queued" || raw.state === "sending" || raw.state === "failed" ? raw.state : "failed";
  return {
    ...raw,
    id,
    payload,
    state,
    ambiguous: state === "failed" ? (raw.ambiguous ?? raw.state !== "failed") : raw.ambiguous,
    error:
      state === "failed" && raw.state !== "failed"
        ? (raw.error ??
          "The app closed while this message was sending. It may have gone through — check Sent before resending.")
        : raw.error,
    deadline: Number.isFinite(raw.deadline) ? raw.deadline : now,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    attempts: Number.isFinite(raw.attempts) && raw.attempts > 0 ? Math.floor(raw.attempts) : 0,
  };
}

export class SendOutbox {
  private readonly records = new Map<string, QueuedSendRecord>();
  private readonly timers = new Map<string, unknown>();
  private readonly inFlight = new Map<string, Promise<void>>();
  private loaded = false;
  /** Bumped by clear(): an attempt that started under the old account must
   * not mutate, persist, or report into the new one when it settles. */
  private generation = 0;
  private persistRetryTimer: unknown = null;
  private flushing: Promise<void> | null = null;
  private persistRetryCount = 0;
  private readonly logEnabled: boolean;

  constructor(
    private readonly storage: SendOutboxStorage,
    private readonly deps: SendOutboxDeps,
  ) {
    this.logEnabled = Boolean(deps.log) || sendLogEnabled();
  }

  private log(stage: string, fields: Record<string, string | number | boolean | undefined> = {}): void {
    if (!this.logEnabled) return;
    const line = formatSendLog(stage, fields);
    if (this.deps.log) this.deps.log(line);
    else console.log(line);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private stats(event: SendStatsEvent): void {
    try {
      this.deps.onStats?.(event);
    } catch {
      /* statistics must never break sending */
    }
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    // Load first, flag second: if storage throws, the next call retries the
    // load instead of treating the queue as empty and letting a later
    // persist overwrite records that are still on disk.
    const rows = this.storage.load();
    const now = this.now();
    for (const raw of rows) {
      const record = normalizeRecord(raw, now);
      if (record) this.records.set(record.id, record);
    }
    this.loaded = true;
    this.log("outbox.loaded", { records: this.records.size });
  }

  private persist(): void {
    const t0 = this.logEnabled ? performance.now() : 0;
    this.storage.save([...this.records.values()]);
    this.persistRetryCount = 0;
    if (this.logEnabled) {
      this.log("outbox.persist", {
        records: this.records.size,
        durMs: (performance.now() - t0).toFixed(3),
      });
    }
  }

  /**
   * Persist for transitions the user has already seen (sent/failed/offline/
   * ack/recover/clear). A failure here must not flip the outcome — e.g. a
   * landed send becoming a failed record invites a duplicate resend — but
   * leaving disk stale has its own cost (a `sending` row resurfaces as
   * ambiguous next launch; a cleared queue resurrects). So retry the write
   * in the background with backoff until it lands; any later successful
   * persist of the current record set also settles it.
   */
  private persistBestEffort(context: string): void {
    try {
      this.persist();
    } catch (error) {
      this.log("outbox.persist-failed", {
        context,
        error: error instanceof Error ? error.message : String(error),
      });
      this.schedulePersistRetry();
    }
  }

  private schedulePersistRetry(): void {
    if (this.persistRetryTimer !== null || this.persistRetryCount >= PERSIST_RETRY_MAX) return;
    const delay = Math.min(30_000, 1_000 * 2 ** this.persistRetryCount);
    this.persistRetryCount += 1;
    const setTimer = this.deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const timer = setTimer(() => {
      this.persistRetryTimer = null;
      this.persistBestEffort("retry");
    }, delay);
    (timer as { unref?: () => void })?.unref?.();
    this.persistRetryTimer = timer;
    this.log("outbox.persist-retry-armed", { delayMs: delay, retry: this.persistRetryCount });
  }

  private emitResult(event: SendResultEvent): void {
    this.log("result", { id: event.id, status: event.status, deadline: event.deadline });
    try {
      this.deps.onResult(event);
    } catch (error) {
      // A broken result listener must not strand the record or reject the
      // attempt; the durable state is already settled by this point.
      console.log("[z8l] send result listener failed:", error);
    }
  }

  /**
   * Persist a send and arm its deadline. Throws when the record cannot be
   * made durable; the renderer must not clear the draft in that case.
   */
  enqueue(payload: SendMailPayload, delayMs: number): QueuedSendRecord {
    this.ensureLoaded();
    const id = payload?.optimisticMessage?.id;
    if (!id || typeof id !== "string") {
      throw new Error("That message has no id, so it cannot be queued to send.");
    }
    const existing = this.records.get(id);
    if (existing && existing.state !== "failed") {
      // A reused optimistic id must not overwrite a queued/in-flight send.
      throw new Error("That message is already queued to send.");
    }
    const now = this.now();
    const record: QueuedSendRecord = {
      id,
      payload,
      deadline: now + Math.max(0, delayMs),
      createdAt: now,
      state: "queued",
      attempts: 0,
    };
    this.records.set(record.id, record);
    const t0 = this.logEnabled ? performance.now() : 0;
    try {
      this.persist();
    } catch (error) {
      if (existing) this.records.set(existing.id, existing);
      else this.records.delete(record.id);
      this.log("enqueue.persist-failed", { id });
      throw error;
    }
    this.arm(record);
    this.stats({ kind: "enqueued" });
    this.log("enqueue.durable", {
      id,
      delayMs: Math.max(0, delayMs),
      deadline: record.deadline,
      persistMs: this.logEnabled ? (performance.now() - t0).toFixed(3) : undefined,
    });
    return record;
  }

  /** Undo. False when the send already left (or is leaving) — too late to unsend. */
  cancel(id: string): boolean {
    this.ensureLoaded();
    const record = this.records.get(id);
    if (!record || record.state !== "queued" || this.inFlight.has(id)) {
      this.log("cancel.too-late", { id, state: record?.state ?? "gone" });
      return false;
    }
    this.disarm(id);
    this.records.delete(id);
    try {
      this.persist();
    } catch {
      // Undo did not become durable; the send is still queued on disk,
      // so restore it here rather than reporting a false undo.
      this.records.set(id, record);
      this.arm(record);
      this.log("cancel.persist-failed", { id });
      return false;
    }
    this.stats({ kind: "undone" });
    this.log("cancel.done", { id });
    return true;
  }

  list(): QueuedSendRecord[] {
    this.ensureLoaded();
    return [...this.records.values()];
  }

  failed(): QueuedSendRecord[] {
    return this.list().filter((record) => record.state === "failed");
  }

  /** The renderer restored the draft from a failed record; forget it. */
  ack(id: string): void {
    this.ensureLoaded();
    const record = this.records.get(id);
    if (!record || record.state !== "failed") return;
    this.records.delete(id);
    // Best-effort: the draft is already restored. If the delete cannot be
    // persisted yet, the background retry clears it; a crash before that
    // resurfaces the failed record and restores the draft a second time,
    // which beats keeping it in memory and guaranteeing that outcome.
    this.persistBestEffort("ack");
    this.log("ack", { id });
  }

  /**
   * Launch recovery: a record left in `sending` crashed mid-send, so it may
   * have committed — mark it failed/ambiguous for draft restore, never
   * resend. Queued records complete now (their undo window was interrupted
   * by the quit/crash; the mail was meant to go).
   */
  recover(): void {
    this.ensureLoaded();
    let changed = false;
    for (const record of this.records.values()) {
      if (record.state === "sending") {
        record.state = "failed";
        record.ambiguous = true;
        record.error =
          "The app closed while this message was sending. It may have gone through — check Sent before resending.";
        changed = true;
      }
    }
    if (changed) this.persistBestEffort("recover");
    const queued = [...this.records.values()].filter((record) => record.state === "queued").length;
    this.log("recover", { queued, ambiguous: changed ? 1 : 0 });
    if (queued > 0) void this.flushAll();
  }

  /** Sign-out: queued mail belongs to the old account and must never send as the new one. */
  clear(): void {
    this.ensureLoaded();
    this.generation += 1;
    for (const id of [...this.timers.keys()]) this.disarm(id);
    this.records.clear();
    // Best-effort with background retry: sign-out must proceed, but a stale
    // queue left on disk would resurrect on the next launch.
    this.persistBestEffort("clear");
    this.log("clear", { generation: this.generation });
  }

  /**
   * Quit / Send now: send everything queued now, ignoring remaining undo
   * time, and wait for attempts already in flight — returning while a send
   * is mid-transport lets quit kill it into the ambiguous state even
   * though it was about to land. Conversations flush in parallel (bounded)
   * so N queued sends do not serialize behind each other's Gmail calls on
   * the quit path; sends within one conversation stay in order.
   */
  async flushAll(): Promise<void> {
    // Coalesce concurrent flushes (recover + Send now + quit): each flush
    // brings its own worker pool, so overlapping flushes would multiply
    // the concurrency bound. A caller that arrives mid-flush waits for it,
    // then flushes again if anything queued in the meantime.
    if (this.flushing) {
      await this.flushing;
      if ([...this.records.values()].some((record) => record.state === "queued")) {
        await this.flushAll();
      }
      return;
    }
    const flushing = this.doFlushAll();
    this.flushing = flushing;
    try {
      await flushing;
    } finally {
      if (this.flushing === flushing) this.flushing = null;
    }
  }

  private async doFlushAll(): Promise<void> {
    this.ensureLoaded();
    const queued = [...this.records.values()]
      .filter((record) => record.state === "queued")
      .sort((a, b) => a.createdAt - b.createdAt || a.deadline - b.deadline);
    const inFlight = [...this.inFlight.values()];
    this.log("flush.start", { queued: queued.length, inFlight: inFlight.length });
    const chains = new Map<string, QueuedSendRecord[]>();
    for (const record of queued) {
      const key = record.payload.optimisticConversationID ?? record.id;
      const chain = chains.get(key);
      if (chain) chain.push(record);
      else chains.set(key, [record]);
    }
    const pendingChains = [...chains.values()];
    const concurrency = Math.max(1, this.deps.flushConcurrency ?? FLUSH_CONCURRENCY);
    const workers = Array.from({ length: Math.min(concurrency, pendingChains.length) }, async () => {
      for (;;) {
        const chain = pendingChains.shift();
        if (!chain) return;
        for (const record of chain) await this.attempt(record.id);
      }
    });
    await Promise.all([...workers, ...inFlight]);
    this.log("flush.done", { queued: queued.length });
  }

  private arm(record: QueuedSendRecord): void {
    this.disarm(record.id);
    const delay = Math.max(0, record.deadline - this.now());
    const setTimer = this.deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const timer = setTimer(() => {
      this.timers.delete(record.id);
      this.log("deadline.fire", { id: record.id, deadline: record.deadline });
      void this.attempt(record.id);
    }, delay);
    (timer as { unref?: () => void })?.unref?.();
    this.timers.set(record.id, timer);
  }

  private disarm(id: string): void {
    const timer = this.timers.get(id);
    if (timer === undefined) return;
    this.timers.delete(id);
    const clearTimer = this.deps.clearTimer ?? ((handle) => clearTimeout(handle as never));
    clearTimer(timer);
  }

  private retryDelayMs(attempts: number): number {
    return offlineRetryDelayMs(attempts, this.deps.offlineRetryMs ?? OFFLINE_RETRY_BASE_MS, this.deps.random);
  }

  private attempt(id: string): Promise<void> {
    const existing = this.inFlight.get(id);
    if (existing) return existing;
    const promise = this.doAttempt(id).catch((error) => {
      // doAttempt handles transport/storage failures itself; anything that
      // still escapes is logged here instead of becoming an unhandled
      // rejection from a timer callback.
      console.log("[z8l] send attempt failed unexpectedly:", error);
    });
    this.inFlight.set(id, promise);
    void promise.then(() => {
      if (this.inFlight.get(id) === promise) this.inFlight.delete(id);
    });
    return promise;
  }

  private async doAttempt(id: string): Promise<void> {
    this.ensureLoaded();
    const record = this.records.get(id);
    if (!record || record.state !== "queued") return;
    const generation = this.generation;
    // True once clear() ran (sign-out/account switch) or the record was
    // replaced: this attempt's outcome belongs to a queue that no longer
    // exists, so it must not persist, re-arm, or report into the new one.
    const stale = () => generation !== this.generation || this.records.get(id) !== record;
    this.disarm(id);
    record.state = "sending";
    record.attempts += 1;
    this.log("attempt.start", { id, attempts: record.attempts });
    try {
      this.persist();
    } catch (error) {
      // Never send what we could not record as sending: a crash after
      // the send would look like a fresh queued record and duplicate.
      record.state = "queued";
      record.deadline = this.now() + this.retryDelayMs(record.attempts);
      record.error = error instanceof Error ? error.message : String(error);
      this.arm(record);
      this.emitResult({ id, status: "offline", error: record.error, deadline: record.deadline });
      return;
    }
    let result: SendMailResult;
    const transportT0 = performance.now();
    this.log("attempt.transport", { id, attempts: record.attempts });
    try {
      result = await this.deps.send(record.payload);
    } catch (error) {
      if (stale()) {
        this.log("attempt.stale-after-clear", { id, outcome: "error" });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (isOfflineSendError(error)) {
        record.state = "queued";
        record.deadline = this.now() + this.retryDelayMs(record.attempts);
        record.error = message;
        this.persistBestEffort("offline");
        this.stats({ kind: "offline" });
        this.arm(record);
        this.log("attempt.offline", {
          id,
          attempts: record.attempts,
          retryDeadline: record.deadline,
          transportMs: this.logEnabled ? (performance.now() - transportT0).toFixed(3) : undefined,
        });
        this.emitResult({ id, status: "offline", error: message, deadline: record.deadline });
      } else {
        record.state = "failed";
        record.error = message;
        record.ambiguous = /may have gone through/.test(message);
        this.persistBestEffort("failed");
        this.stats({ kind: "failed" });
        this.log("attempt.failed", { id, attempts: record.attempts, ambiguous: record.ambiguous });
        this.emitResult({ id, status: "failed", error: message, ambiguous: record.ambiguous });
      }
      return;
    }
    if (stale()) {
      // The send landed under the old account; the queue that owned it is
      // gone, so there is nothing to settle and no one to notify.
      this.log("attempt.stale-after-clear", { id, outcome: "sent" });
      return;
    }
    // The send landed. A persist failure here must not turn it into a
    // failed record (which invites a duplicate resend on restore); the
    // background persist retry clears the stale `sending` row, and if the
    // app dies first, recovery marks it ambiguous rather than resending.
    this.records.delete(id);
    this.persistBestEffort("sent");
    this.stats({
      kind: "sent",
      bufferMs: Math.max(0, this.now() - record.createdAt),
      transportMs: Math.max(0, performance.now() - transportT0),
      attempts: record.attempts,
    });
    this.log("attempt.sent", {
      id,
      attempts: record.attempts,
      transportMs: this.logEnabled ? (performance.now() - transportT0).toFixed(3) : undefined,
    });
    this.emitResult({ id, status: "sent", conversationID: result.conversationID });
  }
}

/** send-outbox.json on disk: atomic replace plus fsync, so a crash cannot lose a confirmed enqueue. */
export function fileSendOutboxStorage(file: () => string): SendOutboxStorage {
  return {
    load() {
      let raw: string;
      try {
        raw = fs.readFileSync(file(), "utf8");
      } catch {
        return [];
      }
      try {
        const parsed = JSON.parse(raw) as { records?: unknown };
        if (!Array.isArray(parsed.records)) throw new Error("send outbox has no records array");
        return parsed.records as QueuedSendRecord[];
      } catch (error) {
        // Keep the damaged file for salvage; starting empty beats crashing,
        // and the Gmail draft autosave still holds the text.
        const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
        try {
          fs.renameSync(file(), `${file()}.corrupt-${stamp}`);
        } catch {
          /* ignore */
        }
        console.log("[z8l] send outbox was corrupt and has been moved aside:", error);
        return [];
      }
    },
    save(records) {
      const target = file();
      if (records.length === 0) {
        fs.rmSync(target, { force: true });
        fsyncDir(path.dirname(target));
        return;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      const fd = fs.openSync(tmp, "w", 0o600);
      try {
        fs.writeSync(fd, JSON.stringify({ version: 1, records }));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, target);
      fsyncDir(path.dirname(target));
    },
  };
}

function fsyncDir(dir: string): void {
  try {
    const fd = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* Directory fsync is best-effort (not supported everywhere). */
  }
}
