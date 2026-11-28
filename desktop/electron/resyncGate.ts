import type { Clock } from "./gmailQuota.js";
import { realClock } from "./gmailQuota.js";

/**
 * Bounds automatic full resyncs. A full sync costs ~5,000 quota units (about 80% of one
 * minute's per-user budget), so a stale or invalid historyId must not trigger one on
 * every poll. The first is free; after that the wait doubles from 10 minutes up to 2 hours
 * and resets after a quiet day.
 */
export class ResyncGate {
  private lastAt = 0;
  private strikes = 0;

  constructor(
    private readonly clock: Clock = realClock,
    private readonly baseMs = 10 * 60 * 1000,
    private readonly maxMs = 2 * 60 * 60 * 1000,
  ) {}

  /** True when a full resync may run now. Records it. */
  tryAcquire(): boolean {
    const now = this.clock.now();
    if (this.lastAt > 0 && now - this.lastAt > 24 * 60 * 60 * 1000) this.strikes = 0;
    if (this.lastAt > 0 && now - this.lastAt < this.waitMs()) return false;
    this.lastAt = now;
    this.strikes += 1;
    return true;
  }

  /** Milliseconds until the next automatic resync is allowed. */
  retryInMs(): number {
    if (this.lastAt === 0) return 0;
    return Math.max(0, this.lastAt + this.waitMs() - this.clock.now());
  }

  private waitMs(): number {
    return Math.min(this.maxMs, this.baseMs * 2 ** Math.max(0, this.strikes - 1));
  }
}
