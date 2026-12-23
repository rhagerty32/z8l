/**
 * Gmail quota accounting for the whole app.
 *
 * Every Gmail REST call goes through one `GmailLimiter` per user. The limiter
 * charges each call its documented quota-unit cost, spaces calls out with a
 * token bucket, caps concurrency, and pauses everything when Gmail says slow
 * down. It has no Electron imports so it is unit tested with a fake clock.
 *
 * Limits (developers.google.com/workspace/gmail/api/reference/quota, 2026):
 *   per user per project: 6,000 units / minute  (= 100 units / second average)
 *   per project:          1,200,000 units / minute
 * We run at 70 units/s sustained (4,200 / minute, 70% of the user limit) with
 * a 140 unit burst, so the worst minute is ~4,340 units (72%). One full-format
 * threads.get (120) and one send (100) each fit inside the burst.
 */

export type QuotaFormat = "full" | "metadata" | "minimal" | "raw";

/** Documented per-call unit costs. `full`/`raw` reads cost 3x `metadata`/`minimal`. */
const FLAT_UNITS: Record<string, number> = {
  "drafts.create": 10,
  "drafts.delete": 10,
  "drafts.list": 5,
  "drafts.send": 100,
  "drafts.update": 15,
  "getProfile": 1,
  "history.list": 2,
  "labels.create": 5,
  "labels.delete": 5,
  "labels.get": 1,
  "labels.list": 1,
  "labels.update": 5,
  "messages.attachments.get": 20,
  "messages.batchDelete": 50,
  "messages.batchModify": 50,
  "messages.delete": 10,
  "messages.list": 5,
  "messages.modify": 5,
  "messages.send": 100,
  "messages.trash": 20,
  "messages.untrash": 5,
  "settings.filters.create": 5,
  "settings.filters.delete": 5,
  "settings.filters.list": 1,
  "settings.forwardingAddresses.list": 1,
  "settings.sendAs.list": 1,
  "settings.getVacation": 1,
  "settings.updateVacation": 5,
  "stop": 50,
  "threads.delete": 20,
  "threads.list": 10,
  "threads.modify": 10,
  "threads.trash": 20,
  "threads.untrash": 10,
  "watch": 100,
};

const FORMAT_UNITS: Record<string, { light: number; heavy: number }> = {
  "drafts.get": { light: 20, heavy: 60 },
  "messages.get": { light: 20, heavy: 60 },
  "threads.get": { light: 40, heavy: 120 },
};

export type GmailMethod = keyof typeof FLAT_UNITS | keyof typeof FORMAT_UNITS;

/** A short line for the meter. The path is a Gmail REST path such as `users/me/threads/abc`. */
export function gmailCallLabel(path: string, format: string | null): string {
  if (path.includes("/attachments/")) return "Fetching a file";
  if (/\/threads\/[^/]+/.test(path)) {
    if (format === "full") return "Fetching a full thread";
    if (format === "metadata" || format === "minimal") return "Fetching thread headers";
    return "Fetching a thread";
  }
  if (path.endsWith("/threads")) return "Listing threads";
  if (/\/messages\/[^/]+/.test(path)) {
    if (format === "full") return "Fetching a full message";
    return "Fetching a message";
  }
  if (path.endsWith("/messages")) return "Listing messages";
  if (path.includes("/drafts")) return "Working on a draft";
  if (path.includes("/history")) return "Checking for new mail";
  if (path.includes("/labels")) return "Reading labels";
  if (path.includes("/send")) return "Sending mail";
  return "Calling Gmail";
}

export function gmailUnits(method: string, format: QuotaFormat = "full"): number {
  const formatted = FORMAT_UNITS[method];
  if (formatted) return format === "metadata" || format === "minimal" ? formatted.light : formatted.heavy;
  const flat = FLAT_UNITS[method];
  if (flat !== undefined) return flat;
  // Unknown method: charge a conservative cost rather than nothing.
  return 20;
}

/** An HTTP batch costs the sum of its parts. Batching saves round trips, not quota. */
export function batchUnits(parts: { method: string; format?: QuotaFormat }[]): number {
  return parts.reduce((sum, part) => sum + gmailUnits(part.method, part.format), 0);
}

/** Lower number runs first. */
export const Priority = {
  /** A message the user is sending, a draft save. */
  send: 0,
  /** An action the user just took: archive, mark read, open a thread, attachment. */
  interactive: 1,
  /** Sync, polling, prefetch, label refresh. */
  background: 2,
} as const;
export type PriorityValue = (typeof Priority)[keyof typeof Priority];

export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const DEFAULT_LIMITS = {
  /** Sustained units per second. 70 = 4,200 / minute, 70% of Gmail's 6,000 / minute per-user limit. */
  ratePerSec: 70,
  /** Burst capacity in units (2 seconds of tokens). */
  burst: 140,
  /** Requests in flight at once. */
  maxConcurrent: 4,
};

/**
 * Headroom background calls leave for the user. Sync, polling and prefetch only start when the
 * bucket would still hold this much afterwards (capped at the burst), and never take the last
 * concurrency slot. Sustained background throughput is unchanged (the bucket refills at the same
 * rate); what changes is that opening a thread finds budget and a free slot waiting instead of
 * queuing behind a sync burst. 0 turns the reserve (budget and slot) off.
 */
export const INTERACTIVE_RESERVE_UNITS = 120;

export type LimiterOptions = Partial<typeof DEFAULT_LIMITS> & { clock?: Clock; interactiveReserve?: number };

type Waiter = {
  cost: number;
  priority: number;
  seq: number;
  start: () => void;
};

/** Gmail's per-user budget. The meter shows the last minute against this. */
export const GMAIL_MINUTE_UNITS = 6_000;

export type GmailJob = { label: string; units: number; state: "wait" | "run" };

type UsageEvent = { at: number; units: number };
type TrackedJob = GmailJob & { id: number };

export class GmailLimiter {
  readonly ratePerSec: number;
  readonly burst: number;
  readonly maxConcurrent: number;
  private readonly clock: Clock;
  private tokens: number;
  private lastRefill: number;
  private pausedUntil = 0;
  private inFlight = 0;
  private seq = 0;
  private waiters: Waiter[] = [];
  private pumping = false;
  private slotWake: (() => void) | null = null;
  private usage: UsageEvent[] = [];
  private jobs: TrackedJob[] = [];
  private jobSeq = 0;
  private arrivalWake: (() => void) | null = null;
  readonly interactiveReserve: number;

  constructor(options: LimiterOptions = {}) {
    this.interactiveReserve = options.interactiveReserve ?? INTERACTIVE_RESERVE_UNITS;
    this.ratePerSec = options.ratePerSec ?? DEFAULT_LIMITS.ratePerSec;
    this.burst = options.burst ?? DEFAULT_LIMITS.burst;
    this.maxConcurrent = options.maxConcurrent ?? DEFAULT_LIMITS.maxConcurrent;
    this.clock = options.clock ?? realClock;
    this.tokens = this.burst;
    this.lastRefill = this.clock.now();
  }

  /** Wait for budget, run `fn`, release the concurrency slot when it settles. */
  run<T>(cost: number, fn: () => Promise<T>, priority: number = Priority.background, label = "Calling Gmail"): Promise<T> {
    const job: TrackedJob = { id: ++this.jobSeq, label, units: cost, state: "wait" };
    this.jobs.push(job);
    return new Promise<T>((resolve, reject) => {
      this.waiters.push({
        cost,
        priority,
        seq: this.seq++,
        start: () => {
          job.state = "run";
          let result: Promise<T>;
          try {
            result = fn();
          } catch (error) {
            result = Promise.reject(error);
          }
          const finish = () => {
            this.jobs = this.jobs.filter((item) => item.id !== job.id);
            this.inFlight -= 1;
            this.slotWake?.();
          };
          result.then(
            (value) => {
              finish();
              resolve(value);
            },
            (error) => {
              finish();
              reject(error);
            },
          );
        },
      });
      // A pump asleep on a background call's budget wakes up for a more urgent one.
      this.arrivalWake?.();
      void this.pump();
    });
  }

  /** Sleep, but wake early when a new call arrives. */
  private napUntilArrival(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (this.arrivalWake === finish) this.arrivalWake = null;
        resolve();
      };
      this.arrivalWake = finish;
      void this.clock.sleep(ms).then(finish);
    });
  }

  /** Gmail said slow down. Hold every queued call until `ms` from now and restart with an empty bucket. */
  pauseFor(ms: number): void {
    if (!(ms > 0)) return;
    const until = this.clock.now() + ms;
    if (until > this.pausedUntil) this.pausedUntil = until;
    this.tokens = Math.min(this.tokens, 0);
  }

  now(): number {
    return this.clock.now();
  }

  sleep(ms: number): Promise<void> {
    return this.clock.sleep(ms);
  }

  get queued(): number {
    return this.waiters.length;
  }

  /** Highest units admitted inside any one-second window since `sinceMs`. */
  peakUnitsPerSecond(sinceMs = 0): number {
    return this.peak(1000, sinceMs);
  }

  /** Highest units admitted inside any 60-second window (Gmail's per-user budget is 6,000). */
  peakUnitsPerMinute(sinceMs = 0): number {
    return this.peak(60_000, sinceMs);
  }

  /** Units spent in the last minute, plus every call that is running or waiting. */
  activity(): { units: number; pausedMs: number; jobs: GmailJob[] } {
    const now = this.clock.now();
    return {
      units: this.totalUnits(now - 60_000),
      pausedMs: Math.max(0, this.pausedUntil - now),
      jobs: this.jobs.map(({ label, units, state }) => ({ label, units, state })),
    };
  }

  totalUnits(sinceMs = 0): number {
    return this.usage.filter((event) => event.at >= sinceMs).reduce((sum, event) => sum + event.units, 0);
  }

  resetUsage(): void {
    this.usage = [];
  }

  private peak(windowMs: number, sinceMs: number): number {
    const events = this.usage.filter((event) => event.at >= sinceMs);
    let best = 0;
    let sum = 0;
    let tail = 0;
    for (let head = 0; head < events.length; head += 1) {
      sum += events[head]!.units;
      while (events[head]!.at - events[tail]!.at >= windowMs) {
        sum -= events[tail]!.units;
        tail += 1;
      }
      if (sum > best) best = sum;
    }
    return best;
  }

  private refill(now: number): void {
    if (now < this.pausedUntil) {
      // Nothing accrues while paused: the bucket restarts empty when the pause ends.
      this.lastRefill = this.pausedUntil;
      return;
    }
    const elapsed = Math.max(0, now - this.lastRefill);
    this.lastRefill = now;
    this.tokens = Math.min(this.burst, this.tokens + (elapsed / 1000) * this.ratePerSec);
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.waiters.length > 0) {
        const now = this.clock.now();
        this.refill(now);
        if (this.pausedUntil > now) {
          await this.clock.sleep(this.pausedUntil - now);
          continue;
        }
        this.waiters.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
        const head = this.waiters[0]!;
        const background = head.priority >= Priority.background;
        const reserving = background && this.interactiveReserve > 0;
        const slots = reserving && this.maxConcurrent > 1 ? this.maxConcurrent - 1 : this.maxConcurrent;
        if (this.inFlight >= slots) {
          await new Promise<void>((resolve) => {
            const wake = () => {
              if (this.slotWake === wake) this.slotWake = null;
              if (this.arrivalWake === wake) this.arrivalWake = null;
              resolve();
            };
            this.slotWake = wake;
            // A background call waiting on the reserved slot gives way to a new urgent call.
            if (background) this.arrivalWake = wake;
          });
          continue;
        }
        // A call bigger than the burst is allowed once the bucket is full; it borrows against future tokens.
        const reserve = background ? this.interactiveReserve : 0;
        const need = Math.min(head.cost + reserve, this.burst);
        if (this.tokens < need) {
          const ms = Math.max(1, Math.ceil(((need - this.tokens) / this.ratePerSec) * 1000));
          if (background) await this.napUntilArrival(ms);
          else await this.clock.sleep(ms);
          continue;
        }
        this.waiters.shift();
        this.tokens -= head.cost;
        this.inFlight += 1;
        this.usage.push({ at: now, units: head.cost });
        if (this.usage.length > 20_000) this.usage.splice(0, this.usage.length - 20_000);
        head.start();
      }
    } finally {
      this.pumping = false;
    }
  }
}

/* ---- Retry policy ---- */

export const MAX_ATTEMPTS = 5;
/** A server-requested wait longer than this is not slept inline. The caller backs off at a higher level. */
export const MAX_INLINE_WAIT_MS = 30_000;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 32_000;

const QUOTA_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"]);
const QUOTA_MESSAGE = /quota exceeded|units per minute|rate.?limit/i;

export type ParsedGmailError = { message: string; reason?: string };

export function isQuotaFailure(status: number, parsed: ParsedGmailError): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  if (parsed.reason && QUOTA_REASONS.has(parsed.reason)) return true;
  return QUOTA_MESSAGE.test(parsed.message);
}

export function isTransientStatus(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504;
}

/** Gmail 403s say "User-rate limit exceeded. Retry after 2026-01-01T00:00:00.000Z". */
export function retryAfterFromMessage(message: string, now: number): number | undefined {
  const match = /retry after\s+(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/i.exec(message);
  if (!match) return undefined;
  const when = Date.parse(match[1]!);
  return Number.isFinite(when) ? Math.max(0, when - now) : undefined;
}

/**
 * Wait before retry number `attempt` (1 = first retry): 1s, 2s, 4s, 8s... plus up to 1s of jitter,
 * capped at 32s. A `Retry-After` from the server is a floor, with a little extra jitter so
 * parallel callers do not wake together.
 */
export function backoffDelayMs(
  attempt: number,
  retryAfterMs?: number,
  random: () => number = Math.random,
): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
  const computed = Math.min(BACKOFF_MAX_MS, exp + Math.floor(random() * 1000));
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.max(computed, retryAfterMs + Math.floor(random() * Math.min(1000, retryAfterMs * 0.1 + 100)));
  }
  return computed;
}

/**
 * Whether replaying this Gmail call can create a second copy of something.
 * GET/PUT/DELETE are idempotent by HTTP semantics. A few POSTs are state
 * setters (label modify, trash/untrash, watch/stop) and are safe to replay.
 * Everything else that creates — messages.send, drafts.create, labels.create,
 * filters.create — is not: Gmail does not dedupe by Message-ID, so a replay
 * after an ambiguous failure is a duplicate.
 */
export function isIdempotentGmailRequest(method: string, path: string): boolean {
  if (method === "GET" || method === "PUT" || method === "DELETE") return true;
  if (method === "PATCH") return true; // labels.update sets fields to given values
  if (method !== "POST") return false;
  return (
    path === "users/me/watch" ||
    path === "users/me/stop" ||
    path === "users/me/messages/batchModify" ||
    /^users\/me\/(?:threads|messages)\/[^/]+\/(?:modify|trash|untrash)$/.test(path)
  );
}

export function shouldRetry(
  status: number,
  parsed: ParsedGmailError,
  attempt: number,
  retryAfterMs?: number,
  idempotent = true,
): boolean {
  if (attempt >= MAX_ATTEMPTS - 1) return false;
  const quota = isQuotaFailure(status, parsed);
  if (!quota && !isTransientStatus(status)) return false;
  // A quota rejection happens before Gmail processes the call, so replaying
  // even a send is safe. A 5xx may arrive after Gmail committed it: only
  // idempotent calls may be replayed, or the recipient gets duplicates.
  if (!quota && !idempotent) return false;
  if (retryAfterMs !== undefined && retryAfterMs > MAX_INLINE_WAIT_MS) return false;
  return true;
}
