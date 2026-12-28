/**
 * Coalescing sync queue with a watchdog (sync audit 2026-12-25, rounds 1+3).
 *
 * The old serial chain appended every request: a burst of push nudges queued
 * a full incremental sync each, and one wedged sync (a stalled body read, a
 * quota retry storm) blocked every later sync behind it forever, silently.
 *
 * Here at most one sync runs and at most one waits. Requests that arrive
 * while one waits merge into it (full beats automatic, user-visible wins, a
 * scoped part that differs from the waiting part upgrades to a whole
 * user-visible automatic sync, which covers labels, drafts and counts).
 * A run that outlives its watchdog is abandoned: its callers resolve false,
 * the waiting sync starts, and `isAbandoned(gen)` lets the worker refuse the
 * abandoned run's late ingests instead of letting two syncs race the cache.
 */

export type SyncFixRequest = {
  kind: "full" | "automatic";
  userVisible: boolean;
  /** Scoped manual sync part. Absent means the whole mailbox sync. */
  part?: "labels" | "drafts" | "counts" | "mail";
};

export function mergeSyncFixRequest(a: SyncFixRequest, b: SyncFixRequest): SyncFixRequest {
  const kind = a.kind === "full" || b.kind === "full" ? "full" : "automatic";
  const userVisible = a.userVisible || b.userVisible;
  if (kind === "full") return { kind, userVisible: true };
  if (a.part && b.part && a.part === b.part) return { kind, userVisible, part: a.part };
  if (a.part && !b.part) return { kind, userVisible };
  if (b.part && !a.part) return { kind, userVisible };
  if (a.part && b.part) return { kind, userVisible: true };
  return { kind, userVisible };
}

type Slot = {
  request: SyncFixRequest;
  promise: Promise<boolean>;
  resolve: (ok: boolean) => void;
};

export class SyncFixQueue {
  private running: { gen: number; request: SyncFixRequest; timer: ReturnType<typeof setTimeout> } | null = null;
  private waiting: Slot | null = null;
  private gen = 0;
  private readonly abandoned = new Set<number>();

  constructor(
    private readonly run: (request: SyncFixRequest, gen: number) => Promise<boolean>,
    private readonly options: {
      watchdogMs: (request: SyncFixRequest) => number;
      onWatchdog?: (request: SyncFixRequest, gen: number) => void;
    },
  ) {}

  get busy(): boolean {
    return this.running !== null;
  }

  isAbandoned(gen: number): boolean {
    return this.abandoned.has(gen);
  }

  enqueue(request: SyncFixRequest): Promise<boolean> {
    if (this.waiting) {
      this.waiting.request = mergeSyncFixRequest(this.waiting.request, request);
      return this.waiting.promise;
    }
    let resolve!: (ok: boolean) => void;
    const promise = new Promise<boolean>((res) => {
      resolve = res;
    });
    const slot: Slot = { request, promise, resolve };
    if (this.running) {
      this.waiting = slot;
    } else {
      this.start(slot);
    }
    return promise;
  }

  private start(slot: Slot): void {
    const gen = ++this.gen;
    const timer = setTimeout(() => {
      if (this.running?.gen !== gen) return;
      this.running = null;
      this.abandoned.add(gen);
      // Bound the set: only recent generations can still be in flight.
      if (this.abandoned.size > 16) {
        for (const old of this.abandoned) {
          if (old !== gen) this.abandoned.delete(old);
          if (this.abandoned.size <= 8) break;
        }
      }
      try {
        this.options.onWatchdog?.(slot.request, gen);
      } catch {
        /* the watchdog report must not wedge the queue */
      }
      slot.resolve(false);
      this.startWaiting();
    }, Math.max(1, this.options.watchdogMs(slot.request)));
    timer.unref?.();
    this.running = { gen, request: slot.request, timer };
    let result: Promise<boolean>;
    try {
      result = Promise.resolve(this.run(slot.request, gen));
    } catch {
      result = Promise.resolve(false);
    }
    void result.then(
      (ok) => this.finish(gen, slot, ok),
      () => this.finish(gen, slot, false),
    );
  }

  private finish(gen: number, slot: Slot, ok: boolean): void {
    if (this.running?.gen !== gen) return; // abandoned; callers already resolved
    clearTimeout(this.running.timer);
    this.running = null;
    slot.resolve(ok);
    this.startWaiting();
  }

  private startWaiting(): void {
    const next = this.waiting;
    this.waiting = null;
    if (next) this.start(next);
  }
}
