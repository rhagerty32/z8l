import { useMemo } from "react";
import type { Space } from "../../spaces/spaceTypes";
import type { SpaceData } from "./useSpaceData";

/** The Threads list, counted once. Tab and rail both read this. */
export function useThreadCensus(_space: Space, data: SpaceData) {
  return useMemo(() => {
    const total = data.match.threads.length;
    return { total, mine: total, countFor: (_userId: string) => 0 };
  }, [data.match.threads]);
}
