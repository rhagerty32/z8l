import type { IndexStore, WriteResult } from "./store.ts";

/**
 * Make the index match Gmail's live thread set (plan §5.1): drop threads Gmail no longer has, and
 * return the ones the index is missing. Only a complete listing may delete.
 */
export function reconcileThreads(store: IndexStore, liveThreadIds: string[], complete: boolean): { missing: string[]; result: WriteResult | null } {
  const live = new Set(liveThreadIds);
  const known = store.allThreadIds();
  const knownSet = new Set(known);
  const missing = liveThreadIds.filter((id) => !knownSet.has(id));
  if (!complete) return { missing, result: null };
  const gone = known.filter((id) => !live.has(id));
  return { missing, result: gone.length ? store.deleteThreads(gone) : null };
}
