export type SyncErrorKind = "expired" | "offline" | "other";

const EXPIRED = /sign in again|refresh token|invalid_grant|reconnect|auth(?:entication)? expired|token expired/i;
const OFFLINE = /network|offline|fetch failed|enotfound|econn|etimedout|timed out|internet|connection/i;

/** Which first-sync error card to show for the worker's error text. */
export function syncErrorKind(authError: string): SyncErrorKind {
  if (EXPIRED.test(authError)) return "expired";
  if (OFFLINE.test(authError)) return "offline";
  return "other";
}
