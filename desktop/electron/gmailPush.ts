/**
 * Shared watch state for Gmail push.
 *
 * The app uses the built-in relay: Gmail notifies a Pub/Sub topic, which pushes
 * to the relay, which pings this app. A notification only says "something changed,
 * newest historyId is N". The app answers with one history.list from its own
 * saved historyId. Notifications can be late or dropped, so a slow poll stays on.
 */

export const RENEW_EVERY_MS = 24 * 60 * 60 * 1000;
/** Gmail watches last 7 days. Renew early if fewer than 2 days are left (after a long sleep). */
export const MIN_REMAINING_MS = 2 * 24 * 60 * 60 * 1000;

export type WatchState = {
  topic: string;
  watchedAt: number;
  /** Epoch ms from the watch response. */
  expiration: number;
  historyId: string;
};

export type PushState = "off" | "needs-consent" | "starting" | "active" | "error";

export type PushStatus = {
  state: PushState;
  detail?: string;
  watchExpiresAt?: number;
  lastNotificationAt?: number;
};

export type PushLike = {
  readonly status: PushStatus;
  readonly active: boolean;
  start(): void;
  stop(): void;
  /** Rejoin or verify the relay socket after sleep, unlock, or a network return. */
  reconnectIfNeeded?(): void;
};

export function shouldRenewWatch(state: WatchState | null, topic: string, now: number): boolean {
  if (!state || state.topic !== topic) return true;
  if (now < state.watchedAt) return true;
  if (now - state.watchedAt >= RENEW_EVERY_MS) return true;
  if (state.expiration - now < MIN_REMAINING_MS) return true;
  return false;
}

/** History ids are unsigned 64-bit decimals. Compare as BigInt, never as numbers. */
export function compareHistoryIds(a: string, b: string): number {
  try {
    const x = BigInt(a || "0");
    const y = BigInt(b || "0");
    return x < y ? -1 : x > y ? 1 : 0;
  } catch {
    return 0;
  }
}

export function isNewerThanSynced(notificationHistoryId: string, syncedHistoryId: string): boolean {
  if (!notificationHistoryId) return false;
  if (!syncedHistoryId) return true;
  return compareHistoryIds(notificationHistoryId, syncedHistoryId) > 0;
}
