import { FetchTimeoutError } from "./fetchTimeout.js";

/**
 * Outcome of the last completed mail sync, for the staleness UI and poll
 * backoff. `lastSyncedAt` itself lives on the mail cache (persisted) and is
 * only advanced by a successful sync — see SyncWorker.markSyncSuccess.
 * A failure never moves it, so "synced 12m ago" stays honest while offline.
 */
export type SyncHealthStatus = "unknown" | "healthy" | "offline" | "error";

export type SyncHealth = {
  status: SyncHealthStatus;
  /** Failed syncs since the last success. Drives poll backoff. */
  consecutiveFailures: number;
  lastFailureAt: number | null;
};

export const UNKNOWN_SYNC_HEALTH: SyncHealth = {
  status: "unknown",
  consecutiveFailures: 0,
  lastFailureAt: null,
};

const OFFLINE_MESSAGE =
  /network|offline|fetch failed|enotfound|econn|etimedout|eai_again|timed out|internet|connection|socket hang up/i;
const OFFLINE_CODES = new Set(["ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

/** Network-shaped failures are "offline"; Gmail saying no (auth, quota, 4xx/5xx) is "error". */
export function classifySyncFailure(error: unknown): "offline" | "error" {
  const root =
    error && typeof error === "object" && "failure" in error
      ? (error as { failure: unknown }).failure
      : error;
  if (root instanceof FetchTimeoutError) return "offline";
  const cause = (root as { cause?: { code?: unknown } } | null)?.cause;
  if (typeof cause?.code === "string" && OFFLINE_CODES.has(cause.code)) return "offline";
  const status = (root as { status?: unknown } | null)?.status;
  if (status === 0) return "offline";
  const message = root instanceof Error ? root.message : String(root);
  return OFFLINE_MESSAGE.test(message) ? "offline" : "error";
}

export class SyncHealthTracker {
  private health: SyncHealth = { ...UNKNOWN_SYNC_HEALTH };

  snapshot(): SyncHealth {
    return { ...this.health };
  }

  /** Returns true when the visible health changed (a transition worth pushing). */
  noteSuccess(): boolean {
    const changed = this.health.status !== "healthy" || this.health.consecutiveFailures !== 0;
    this.health = { status: "healthy", consecutiveFailures: 0, lastFailureAt: this.health.lastFailureAt };
    return changed;
  }

  /** Returns true when the visible health changed. Every failure counts, so this is true unless already recorded identically. */
  noteFailure(kind: "offline" | "error", now: number): boolean {
    this.health = {
      status: kind,
      consecutiveFailures: this.health.consecutiveFailures + 1,
      lastFailureAt: now,
    };
    return true;
  }

  reset(): void {
    this.health = { ...UNKNOWN_SYNC_HEALTH };
  }
}
