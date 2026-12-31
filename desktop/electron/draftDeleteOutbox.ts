/**
 * Durable Gmail draft-delete intents, owned by the main process.
 *
 * Draft deletion used to be fire-and-forget from the renderer (and two
 * quick retries after a send): quit, crash, or go offline at the wrong
 * moment and the draft the user just sent/cleared/deleted stayed in Gmail,
 * ready for the next sync to adopt back into the composer. Now every
 * delete is persisted here first — enqueue returns only once the intent is
 * on disk — and retried with backoff until Gmail confirms or says the
 * draft is already gone (404 counts as done).
 *
 * Intents are account-scoped: an intent queued under one account waits,
 * untouched, while another account is signed in, instead of deleting (or
 * failing against) the wrong mailbox.
 */

export type DraftDeleteIntent = {
  id: string;
  account: string;
  draftId: string;
  gmailMessageID: string;
  reason: string;
  attempts: number;
  nextAt: number;
  createdAt: number;
};

export type DraftDeleteOutboxStorage = {
  load(): DraftDeleteIntent[];
  /** Synchronous and durable: enqueue is not confirmed until this returns. */
  save(rows: DraftDeleteIntent[]): void;
};

/** Thrown by the delete function when the intent's account is not signed
 *  in. The intent waits without burning an attempt. */
export class DraftDeleteWaitError extends Error {
  constructor(message = "Draft delete waits for its account.") {
    super(message);
    this.name = "DraftDeleteWaitError";
  }
}

export type DraftDeleteOutboxDeps = {
  /** Delete one intent in Gmail. Resolve on success or already-gone. */
  deleteDraft: (intent: DraftDeleteIntent) => Promise<void>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  random?: () => number;
  log?: (line: string) => void;
};

const RETRY_BASE_MS = 5_000;
const RETRY_CAP_MS = 5 * 60_000;
const ACCOUNT_WAIT_MS = 60_000;
const MAX_PARALLEL = 4;

export function draftDeleteRetryMs(attempts: number, random: () => number = Math.random): number {
  const nominal = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1));
  return Math.round(nominal * (0.75 + 0.25 * Math.min(1, Math.max(0, random()))));
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      ((error as { status?: unknown }).status === 404 ||
        (error as { isNotFound?: unknown }).isNotFound === true),
  );
}

function normalize(raw: Partial<DraftDeleteIntent>, now: number): DraftDeleteIntent | null {
  const draftId = typeof raw.draftId === "string" ? raw.draftId.trim() : "";
  const gmailMessageID = typeof raw.gmailMessageID === "string" ? raw.gmailMessageID.trim() : "";
  if (!draftId && !gmailMessageID) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `${draftId || gmailMessageID}:${now}`,
    account: typeof raw.account === "string" ? raw.account.trim().toLowerCase() : "",
    draftId,
    gmailMessageID,
    reason: typeof raw.reason === "string" ? raw.reason : "deleted",
    attempts: typeof raw.attempts === "number" ? raw.attempts : 0,
    nextAt: typeof raw.nextAt === "number" ? raw.nextAt : now,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : now,
  };
}

export class DraftDeleteOutbox {
  private rows: DraftDeleteIntent[];
  private timer: unknown = null;
  private running = false;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly storage: DraftDeleteOutboxStorage,
    private readonly deps: DraftDeleteOutboxDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.setTimer =
      deps.setTimer ??
      ((fn, ms) => {
        const timer = setTimeout(fn, ms);
        timer.unref?.();
        return timer;
      });
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    const now = this.now();
    this.rows = storage
      .load()
      .map((row) => normalize(row, now))
      .filter((row): row is DraftDeleteIntent => row !== null);
    // Intents left by a quit/crash retry promptly on this launch.
    if (this.rows.length > 0) this.schedule(0);
  }

  list(): DraftDeleteIntent[] {
    return [...this.rows];
  }

  /**
   * Persist a delete intent and kick the runner. Dedupes by account +
   * draft/message id, so send + clear + trash racing for the same draft
   * queue one delete. Returns the stored intent (existing one on dedupe).
   */
  enqueue(input: {
    account?: string;
    draftId?: string;
    gmailMessageID?: string;
    reason?: string;
  }): DraftDeleteIntent | null {
    const now = this.now();
    const intent = normalize(
      {
        id: `${input.draftId?.trim() || input.gmailMessageID?.trim() || "draft"}:${now}:${Math.random().toString(36).slice(2, 8)}`,
        account: input.account ?? "",
        draftId: input.draftId ?? "",
        gmailMessageID: input.gmailMessageID ?? "",
        reason: input.reason ?? "deleted",
        attempts: 0,
        nextAt: now,
        createdAt: now,
      },
      now,
    );
    if (!intent) return null;
    const existing = this.rows.find(
      (row) =>
        row.account === intent.account &&
        ((intent.draftId && row.draftId === intent.draftId) ||
          (intent.gmailMessageID && row.gmailMessageID === intent.gmailMessageID)),
    );
    if (existing) {
      this.schedule(0);
      return existing;
    }
    this.rows.push(intent);
    this.persist();
    this.schedule(0);
    return intent;
  }

  /** Retry everything due now (sign-in, account switch, reconnect). */
  kick() {
    const now = this.now();
    for (const row of this.rows) row.nextAt = Math.min(row.nextAt, now);
    this.schedule(0);
  }

  private persist() {
    this.storage.save(this.rows);
  }

  private schedule(delayMs: number) {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.runDue();
    }, Math.max(0, delayMs));
  }

  private scheduleNext() {
    if (this.rows.length === 0) return;
    const earliest = Math.min(...this.rows.map((row) => row.nextAt));
    this.schedule(Math.max(250, earliest - this.now()));
  }

  async runDue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const now = this.now();
      const due = this.rows.filter((row) => row.nextAt <= now).slice(0, MAX_PARALLEL);
      await Promise.all(due.map((row) => this.attempt(row)));
    } finally {
      this.running = false;
      this.scheduleNext();
    }
  }

  private async attempt(intent: DraftDeleteIntent): Promise<void> {
    try {
      await this.deps.deleteDraft(intent);
      this.rows = this.rows.filter((row) => row.id !== intent.id);
      this.persist();
    } catch (error) {
      if (isNotFound(error)) {
        this.rows = this.rows.filter((row) => row.id !== intent.id);
        this.persist();
        return;
      }
      if (error instanceof DraftDeleteWaitError) {
        intent.nextAt = this.now() + ACCOUNT_WAIT_MS;
        this.persist();
        return;
      }
      intent.attempts += 1;
      intent.nextAt = this.now() + draftDeleteRetryMs(intent.attempts, this.deps.random);
      this.persist();
      this.deps.log?.(
        `[z8l] draft delete retry ${intent.attempts} for ${intent.draftId || intent.gmailMessageID}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
