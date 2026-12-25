import type { Clock } from "./gmailQuota.js";
import { realClock } from "./gmailQuota.js";

/**
 * Bounds automatic full resyncs. A full sync costs ~5,000 quota units (about 80% of one
 * minute's per-user budget), so a stale or invalid historyId must not trigger one on
 * every poll. The first is free; after that the wait doubles from 10 minutes up to 2 hours
 * and resets after a quiet day.
 *
 * Prefer `canAcquire()` + `recordResync()` around the work over `tryAcquire()`:
 * acquiring before the resync runs means a recovery that fails (or never runs)
 * still consumes the gate, and the next poll re-parks the same delta instead of
 * retrying the recovery. `release()` undoes the most recent acquisition for
 * callers that already acquired and then could not run.
 */
export class ResyncGate {
  private lastAt = 0;
  private strikes = 0;
  private prevLastAt = 0;

  constructor(
    private readonly clock: Clock = realClock,
    private readonly baseMs = 10 * 60 * 1000,
    private readonly maxMs = 2 * 60 * 60 * 1000,
  ) {}

  /** True when a full resync may run now. Does not record it. */
  canAcquire(): boolean {
    const now = this.clock.now();
    if (this.lastAt === 0) return true;
    const elapsed = now - this.lastAt;
    if (elapsed > 24 * 60 * 60 * 1000) return true;
    // A clock that jumped backwards must not park resyncs for longer than maxMs.
    return elapsed >= this.waitMs() || elapsed < -this.maxMs;
  }

  /** Record that an automatic full resync actually ran (or is running). */
  recordResync(): void {
    const now = this.clock.now();
    if (this.lastAt > 0 && now - this.lastAt > 24 * 60 * 60 * 1000) this.strikes = 0;
    this.prevLastAt = this.lastAt;
    this.lastAt = now;
    this.strikes += 1;
  }

  /** True when a full resync may run now. Records it. */
  tryAcquire(): boolean {
    if (!this.canAcquire()) return false;
    this.recordResync();
    return true;
  }

  /**
   * Undo the most recent acquisition — the recovery it was taken for failed
   * before doing the work, so the next poll may retry instead of waiting out
   * the backoff with a delta it cannot replay.
   */
  release(): void {
    if (this.strikes === 0) return;
    this.strikes -= 1;
    this.lastAt = this.prevLastAt;
    this.prevLastAt = 0;
  }

  /** Forget all strikes (sign-out / account switch / a resync the user asked for). */
  reset(): void {
    this.lastAt = 0;
    this.prevLastAt = 0;
    this.strikes = 0;
  }

  /** Milliseconds until the next automatic resync is allowed. */
  retryInMs(): number {
    if (this.lastAt === 0 || this.canAcquire()) return 0;
    return Math.min(this.maxMs, Math.max(0, this.lastAt + this.waitMs() - this.clock.now()));
  }

  private waitMs(): number {
    return Math.min(this.maxMs, this.baseMs * 2 ** Math.max(0, this.strikes - 1));
  }
}
