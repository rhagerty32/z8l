/** Pull Spaces from Supabase at most this often unless the user edits, asks, or the cache is empty. */
export const SPACES_CLOUD_TTL_MS = 30 * 60_000;

export type SpacesCloudPullReason = "startup" | "interval" | "focus" | "edit" | "manual";

/** Interval and focus reuse the in-memory sync. Startup, edits, and an explicit sync still pull. */
export function shouldPullSpacesCloud(opts: {
  lastSyncedAt: number | null;
  now: number;
  reason: SpacesCloudPullReason;
  ttlMs?: number;
}): boolean {
  if (opts.reason === "startup" || opts.reason === "edit" || opts.reason === "manual") return true;
  if (opts.lastSyncedAt == null) return true;
  const ttl = opts.ttlMs ?? SPACES_CLOUD_TTL_MS;
  return opts.now - opts.lastSyncedAt >= ttl;
}
