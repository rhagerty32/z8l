import { realClock, type Clock } from "./gmailQuota.js";

/**
 * Coalesces per-thread label writes (archive, mark read, spam, ...) that arrive close together into
 * `users.messages.batchModify` calls: up to 1,000 message ids for a flat 50 units, where one
 * `threads.modify` per thread costs 10 each. A bulk action on 500 threads is a burst of 500 single
 * writes from the renderer; this turns it into a couple of calls.
 *
 * A thread whose message ids are not all known (never synced, just sent from here) falls back to
 * `threads.modify`, which is correct for any thread but costs 10 units.
 *
 * Failure handling is the caller's: `onFailed` gets every entry of a failed call so it can roll all
 * of them back and show one Retry toast.
 */

export const MAX_BATCH_IDS = 1000;
export const DEFAULT_WINDOW_MS = 40;
export const DEFAULT_MAX_WAIT_MS = 250;
const SINGLE_CONCURRENCY = 4;

export type BatchEntry<Meta = unknown> = {
  threadID: string;
  add: string[];
  remove: string[];
  /** Every Gmail message id in the thread, or null when that is not known. */
  messageIDs: string[] | null;
  meta: Meta;
};

export type BatchExecutor = {
  /** Resolve null on success, or the failure text. Must not throw. */
  batchModify(ids: string[], add: string[], remove: string[]): Promise<string | null>;
  modifyThread(threadID: string, add: string[], remove: string[]): Promise<string | null>;
};

export type LabelBatcherOptions<Meta> = {
  clock?: Clock;
  windowMs?: number;
  maxWaitMs?: number;
  maxIds?: number;
  /** Called just before a write is sent, so the caller can recognize its own echo in `history.list`. */
  onWriting?: (entries: BatchEntry<Meta>[]) => void;
  /** Called once per failed Gmail call with every entry in it. */
  onFailed: (entries: BatchEntry<Meta>[], message: string) => void;
  /** Called once per successful Gmail call (durable-outbox confirmation). */
  onSucceeded?: (entries: BatchEntry<Meta>[]) => void;
};

type Pending<Meta> = { entry: BatchEntry<Meta>; key: string; done: () => void };

export function labelKey(add: string[], remove: string[]): string {
  return `+${[...add].sort().join(",")}|-${[...remove].sort().join(",")}`;
}

export class LabelBatcher<Meta = unknown> {
  private pending: Pending<Meta>[] = [];
  private tail: Promise<void> = Promise.resolve();
  private timerRunning = false;
  private firstAt = 0;
  private lastAt = 0;
  private readonly clock: Clock;
  private readonly windowMs: number;
  private readonly maxWaitMs: number;
  private readonly maxIds: number;

  constructor(
    private readonly exec: BatchExecutor,
    private readonly options: LabelBatcherOptions<Meta>,
  ) {
    this.clock = options.clock ?? realClock;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    this.maxIds = options.maxIds ?? MAX_BATCH_IDS;
  }

  /** Resolves once the Gmail call carrying this entry has finished, success or failure. */
  submit(entry: BatchEntry<Meta>): Promise<void> {
    const key = labelKey(entry.add, entry.remove);
    // Two different changes to one thread must reach Gmail in the order they were made.
    if (this.pending.some((item) => item.entry.threadID === entry.threadID && item.key !== key)) {
      this.flushNow();
    }
    return new Promise<void>((resolve) => {
      this.pending.push({ entry, key, done: resolve });
      const now = this.clock.now();
      if (this.pending.length === 1) this.firstAt = now;
      this.lastAt = now;
      this.arm();
    });
  }

  /** Send everything queued and wait for it. Call before any other write that must not overtake these. */
  async drain(): Promise<void> {
    this.flushNow();
    await this.tail;
  }

  private arm(): void {
    if (this.timerRunning) return;
    this.timerRunning = true;
    void (async () => {
      try {
        while (this.pending.length > 0) {
          const now = this.clock.now();
          const quiet = now - this.lastAt >= this.windowMs;
          const overdue = now - this.firstAt >= this.maxWaitMs;
          if (quiet || overdue) {
            this.flushNow();
            continue;
          }
          const untilQuiet = this.windowMs - (now - this.lastAt);
          const untilOverdue = this.maxWaitMs - (now - this.firstAt);
          await this.clock.sleep(Math.max(1, Math.min(untilQuiet, untilOverdue)));
        }
      } finally {
        this.timerRunning = false;
        if (this.pending.length > 0) this.arm();
      }
    })();
  }

  private flushNow(): void {
    if (this.pending.length === 0) return;
    const batch = this.pending;
    this.pending = [];
    this.firstAt = this.clock.now();
    this.tail = this.tail.then(() => this.run(batch)).catch(() => undefined);
  }

  private async run(batch: Pending<Meta>[]): Promise<void> {
    const groups = new Map<string, Pending<Meta>[]>();
    for (const item of batch) {
      const list = groups.get(item.key);
      if (list) list.push(item);
      else groups.set(item.key, [item]);
    }
    this.options.onWriting?.(batch.map((item) => item.entry));
    for (const items of groups.values()) {
      const { add, remove } = items[0]!.entry;
      const batchable: Pending<Meta>[] = [];
      const singles: Pending<Meta>[] = [];
      for (const item of items) {
        const ids = item.entry.messageIDs;
        if (ids && ids.length > 0 && ids.length <= this.maxIds) batchable.push(item);
        else singles.push(item);
      }
      for (const chunk of this.chunks(batchable)) {
        const ids = [...new Set(chunk.flatMap((item) => item.entry.messageIDs ?? []))];
        const failure = await this.exec.batchModify(ids, add, remove);
        this.finish(chunk, failure);
      }
      await this.runSingles(singles, add, remove);
    }
  }

  /** Whole threads per call, at most `maxIds` message ids each. */
  private chunks(items: Pending<Meta>[]): Pending<Meta>[][] {
    const out: Pending<Meta>[][] = [];
    let current: Pending<Meta>[] = [];
    let ids = 0;
    for (const item of items) {
      const count = item.entry.messageIDs?.length ?? 0;
      if (current.length > 0 && ids + count > this.maxIds) {
        out.push(current);
        current = [];
        ids = 0;
      }
      current.push(item);
      ids += count;
    }
    if (current.length > 0) out.push(current);
    return out;
  }

  private async runSingles(items: Pending<Meta>[], add: string[], remove: string[]): Promise<void> {
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const item = items[next++]!;
        const failure = await this.exec.modifyThread(item.entry.threadID, add, remove);
        this.finish([item], failure);
      }
    };
    await Promise.all(Array.from({ length: Math.min(SINGLE_CONCURRENCY, items.length) }, worker));
  }

  private finish(items: Pending<Meta>[], failure: string | null): void {
    try {
      if (failure !== null) this.options.onFailed(items.map((item) => item.entry), failure);
      else this.options.onSucceeded?.(items.map((item) => item.entry));
    } finally {
      for (const item of items) item.done();
    }
  }
}
