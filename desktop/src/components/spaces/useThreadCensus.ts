import { useMemo } from "react";
import type { Space } from "../../spaces/spaceTypes";
import { countMergedThreads, mergeThreads } from "../../spaces/sharedModel";
import { useShared, useSharedView } from "../../spaces/sharedStore";
import type { SpaceData } from "./useSpaceData";

const EMPTY_ROOTS: Record<string, string> = {};

/** The Threads list, counted once. Tab, rail, and member rows all read this. */
export function useThreadCensus(space: Space, data: SpaceData) {
  const shared = useSharedView(space);
  const roots = useShared((s) => (space.shared ? (s.reports[space.shared.spaceId]?.roots ?? EMPTY_ROOTS) : EMPTY_ROOTS));
  return useMemo(() => {
    if (!shared) {
      const total = data.match.threads.length;
      return { total, mine: total, countFor: (_userId: string) => 0 };
    }
    const local = data.match.threads.map((c) => ({ id: c.id, lastAt: Date.parse(c.lastMessageAt) || 0 }));
    const items = mergeThreads(local, shared, roots, "everyone");
    const census = countMergedThreads(items, shared.me?.userId ?? null);
    const mine = shared.me ? (census.byUser.get(shared.me.userId) ?? 0) : 0;
    return {
      total: census.total,
      mine,
      countFor: (userId: string) => census.byUser.get(userId) ?? 0,
    };
  }, [shared, roots, data.match.threads]);
}
