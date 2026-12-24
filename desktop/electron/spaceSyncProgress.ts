/** Drop repeat share-progress RPCs when the done/total pair did not change. */
export type SpaceSyncProgress = { done: number; total: number };

export function shouldReportSpaceSyncProgress(
  previous: SpaceSyncProgress | null,
  next: SpaceSyncProgress,
): boolean {
  if (next.total <= 0) return previous != null;
  if (!previous) return true;
  return previous.done !== next.done || previous.total !== next.total;
}

export function createSpaceSyncProgressGate() {
  const last = new Map<string, SpaceSyncProgress>();

  return {
    shouldSend(spaceId: string, done: number, total: number): boolean {
      const prev = last.get(spaceId) ?? null;
      if (!shouldReportSpaceSyncProgress(prev, { done, total })) return false;
      if (total > 0) last.set(spaceId, { done, total });
      else last.delete(spaceId);
      return true;
    },
  };
}
