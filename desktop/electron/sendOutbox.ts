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
  offlineRetryMs?: number;
};

const OFFLINE_RETRY_MS = 30_000;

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

export class SendOutbox {
  private readonly records = new Map<string, QueuedSendRecord>();
  private readonly timers = new Map<string, unknown>();
  private readonly inFlight = new Set<string>();
  private loaded = false;

  constructor(
    private readonly storage: SendOutboxStorage,
    private readonly deps: SendOutboxDeps,
  ) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    for (const record of this.storage.load()) {
      if (record?.id && record.payload) this.records.set(record.id, record);
    }
  }

  private persist(): void {
    this.storage.save([...this.records.values()]);
  }

  /**
   * Persist a send and arm its deadline. Throws when the record cannot be
   * made durable; the renderer must not clear the draft in that case.
   */
  enqueue(payload: SendMailPayload, delayMs: number): QueuedSendRecord {
    this.ensureLoaded();
    const existing = this.records.get(payload.optimisticMessage.id);
    if (existing && existing.state !== "failed") {
      // A reused optimistic id must not overwrite a queued/in-flight send.
      throw new Error("That message is already queued to send.");
    }
    const now = this.now();
    const record: QueuedSendRecord = {
      id: payload.optimisticMessage.id,
      payload,
      deadline: now + Math.max(0, delayMs),
      createdAt: now,
      state: "queued",
      attempts: 0,
    };
    this.records.set(record.id, record);
    try {
      this.persist();
    } catch (error) {
      if (existing) this.records.set(existing.id, existing);
      else this.records.delete(record.id);
      throw error;
    }
    this.arm(record);
    return record;
  }

  /** Undo. False when the send already left (or is leaving) — too late to unsend. */
  cancel(id: string): boolean {
    this.ensureLoaded();
    const record = this.records.get(id);
    if (!record || record.state !== "queued" || this.inFlight.has(id)) return false;
    this.disarm(id);
    this.records.delete(id);
    try {
      this.persist();
    } catch {
      // Undo did not become durable; the send is still queued on disk,
      // so restore it here rather than reporting a false undo.
      this.records.set(id, record);
      this.arm(record);
      return false;
    }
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
    try {
      this.persist();
    } catch {
      this.records.set(id, record);
    }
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
    if (changed) {
      try { this.persist(); } catch { /* in-memory state still prevents a blind resend this launch */ }
    }
    for (const record of [...this.records.values()]) {
      if (record.state === "queued") void this.attempt(record.id);
    }
  }

  /** Sign-out: queued mail belongs to the old account and must never send as the new one. */
  clear(): void {
    this.ensureLoaded();
    for (const id of [...this.timers.keys()]) this.disarm(id);
    this.records.clear();
    try {
      this.persist();
    } catch {
      /* sign-out must proceed; in-memory queue is empty */
    }
  }

  /** Quit: send everything queued now, ignoring remaining undo time. */
  async flushAll(): Promise<void> {
    this.ensureLoaded();
    for (const record of [...this.records.values()]) {
      if (record.state === "queued") await this.attempt(record.id);
    }
  }

  private arm(record: QueuedSendRecord): void {
    this.disarm(record.id);
    const delay = Math.max(0, record.deadline - this.now());
    const setTimer = this.deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const timer = setTimer(() => {
      this.timers.delete(record.id);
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

  private async attempt(id: string): Promise<void> {
    this.ensureLoaded();
    const record = this.records.get(id);
    if (!record || record.state !== "queued" || this.inFlight.has(id)) return;
    this.disarm(id);
    this.inFlight.add(id);
    record.state = "sending";
    record.attempts += 1;
    try {
      try {
        this.persist();
      } catch (error) {
        // Never send what we could not record as sending: a crash after
        // the send would look like a fresh queued record and duplicate.
        record.state = "queued";
        record.deadline = this.now() + (this.deps.offlineRetryMs ?? OFFLINE_RETRY_MS);
        record.error = error instanceof Error ? error.message : String(error);
        this.arm(record);
        this.deps.onResult({ id, status: "offline", error: record.error });
        return;
      }
      let result: SendMailResult;
      try {
        result = await this.deps.send(record.payload);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (isOfflineSendError(error)) {
          record.state = "queued";
          record.deadline = this.now() + (this.deps.offlineRetryMs ?? OFFLINE_RETRY_MS);
          record.error = message;
          try { this.persist(); } catch { /* retry timer below still holds it in memory */ }
          this.arm(record);
          this.deps.onResult({ id, status: "offline", error: message });
        } else {
          record.state = "failed";
          record.error = message;
          record.ambiguous = /may have gone through/.test(message);
          try { this.persist(); } catch { /* failed record stays in memory for restore */ }
          this.deps.onResult({ id, status: "failed", error: message, ambiguous: record.ambiguous });
        }
        return;
      }
      // The send landed. A persist failure here must not turn it into a
      // failed record (which invites a duplicate resend on restore).
      this.records.delete(id);
      try {
        this.persist();
      } catch {
        /* disk still holds a "sending" record; recovery marks it
           ambiguous rather than resending, and the user just saw sent */
      }
      this.deps.onResult({ id, status: "sent", conversationID: result.conversationID });
    } finally {
      this.inFlight.delete(id);
    }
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
        return Array.isArray(parsed.records) ? (parsed.records as QueuedSendRecord[]) : [];
      } catch (error) {
        // Keep the damaged file for salvage; starting empty beats crashing,
        // and the Gmail draft autosave still holds the text.
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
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
      try {
        const dir = fs.openSync(path.dirname(target), "r");
        try {
          fs.fsyncSync(dir);
        } finally {
          fs.closeSync(dir);
        }
      } catch {
        /* Directory fsync is best-effort (not supported everywhere). */
      }
    },
  };
}
