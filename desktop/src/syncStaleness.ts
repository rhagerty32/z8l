import type { SyncHealth } from "./desktopApi.ts";

/** Healthy but not synced for this long (focused poll is 30s) means something is wedged. */
export const STALE_AFTER_MS = 5 * 60_000;

export type SyncStaleSegment = {
  /** Short label for the pulse, e.g. "Offline · 12m ago". */
  label: string;
  /** Full sentence for the tooltip. */
  title: string;
};

function ageLabel(ageMs: number): string | null {
  if (ageMs < 60_000) return null;
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Key for one stale episode. A new successful sync changes `lastSyncedAt`. */
export function staleRetryKey(lastSyncedAt: number | null): string {
  return lastSyncedAt === null ? "none" : String(lastSyncedAt);
}

/**
 * True when the pulse must check Gmail once before it may show Stale, Offline,
 * or Sync failed. UI preview keeps the fixture on screen and does not retry.
 */
export function shouldAutoRetryStale(input: {
  preview: boolean;
  signedIn: boolean;
  syncing: boolean;
  hasSegment: boolean;
  retryKey: string;
  retriedKey: string | null;
}): boolean {
  if (input.preview || !input.signedIn || input.syncing || !input.hasSegment) return false;
  return input.retriedKey !== input.retryKey;
}

/**
 * The stale segment after the automatic retry. Hide it while that retry is
 * still due or in flight, so the pulse does not ask for Retry first.
 */
export function visibleStaleSegment(input: {
  segment: SyncStaleSegment | null;
  preview: boolean;
  retrying: boolean;
  retryKey: string;
  retriedKey: string | null;
}): SyncStaleSegment | null {
  if (!input.segment) return null;
  if (input.preview) return input.segment;
  if (input.retrying || input.retriedKey !== input.retryKey) return null;
  return input.segment;
}

/**
 * The stale/offline segment of the inbox pulse, or null when mail is fresh.
 * While a sync is running the syncing label already says so; signed out there
 * is nothing to be stale. `lastSyncedAt` only advances on a successful sync,
 * so the age here is the age of the mail on screen.
 */
export function syncStaleSegment(input: {
  health: SyncHealth;
  lastSyncedAt: number | null;
  now: number;
  syncing: boolean;
  signedIn: boolean;
}): SyncStaleSegment | null {
  if (!input.signedIn || input.syncing) return null;
  const ageMs = input.lastSyncedAt === null ? null : Math.max(0, input.now - input.lastSyncedAt);
  const failed = input.health.status === "offline" || input.health.status === "error";
  const stale = ageMs !== null && ageMs > STALE_AFTER_MS;
  if (!failed && !stale) return null;
  if (!failed && input.health.status === "healthy" && ageMs !== null && ageMs <= STALE_AFTER_MS) return null;

  const head = input.health.status === "offline" ? "Offline" : failed ? "Sync failed" : "Stale";
  const age = ageMs === null ? null : ageLabel(ageMs);
  const label = age ? `${head} · ${age}` : input.lastSyncedAt === null && failed ? `${head} · not synced yet` : head;
  const synced =
    input.lastSyncedAt === null
      ? "Mail has not synced yet this account."
      : `Last synced ${new Date(input.lastSyncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`;
  const failures =
    input.health.consecutiveFailures > 1 ? ` ${input.health.consecutiveFailures} failed attempts.` : "";
  return { label, title: `${synced}${failures} Retry to check Gmail now.` };
}
