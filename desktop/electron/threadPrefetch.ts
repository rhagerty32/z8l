/**
 * Background thread-body warming. Visible-row dwell and j/k/triage share one
 * concurrency pool so Gmail's interactive reserve stays free for a click or send.
 *
 * Two lanes: `visible` is the current viewport (replaced on scroll, so off-screen
 * rows never start), `nudge` is the few neighbors of the selection. In-flight
 * hydrates run to completion; only queued work is dropped.
 */

export const PREFETCH_CONCURRENCY = 5;

export type PrefetchLane = "visible" | "nudge";

export type ThreadPrefetchQueue = {
  /** Replace the viewport set and drop queued ids that are no longer wanted. Does not start hydrates. */
  setVisible(ids: readonly string[]): void;
  /** Replace the viewport set and enqueue those ids. */
  prefetchVisible(ids: readonly string[]): void;
  /** Replace the j/k / triage set and enqueue those ids. */
  prefetchNudge(ids: readonly string[]): void;
};

export function createThreadPrefetchQueue(options: {
  concurrency?: number;
  isWarm: (id: string) => boolean;
  hydrate: (id: string) => Promise<void>;
}): ThreadPrefetchQueue {
  const concurrency = options.concurrency ?? PREFETCH_CONCURRENCY;
  const lanes: Record<PrefetchLane, string[]> = { visible: [], nudge: [] };
  let queue: string[] = [];
  const inFlight = new Set<string>();
  let running = 0;

  const unique = (ids: readonly string[]): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  };

  const wanted = (): Set<string> => new Set([...lanes.visible, ...lanes.nudge]);

  const prune = () => {
    const keep = wanted();
    queue = queue.filter((id) => keep.has(id) && !inFlight.has(id) && !options.isWarm(id));
  };

  const enqueue = (ids: readonly string[], front = false) => {
    const keep = wanted();
    const fresh: string[] = [];
    for (const id of ids) {
      if (!id || !keep.has(id) || inFlight.has(id) || options.isWarm(id) || fresh.includes(id)) continue;
      fresh.push(id);
    }
    if (fresh.length === 0) {
      pump();
      return;
    }
    const rest = queue.filter((id) => !fresh.includes(id));
    queue = front ? [...fresh, ...rest] : [...rest, ...fresh];
    pump();
  };

  const pump = () => {
    while (running < concurrency) {
      prune();
      const id = queue.shift();
      if (!id) break;
      if (inFlight.has(id) || options.isWarm(id)) continue;
      running += 1;
      inFlight.add(id);
      void options
        .hydrate(id)
        .catch(() => undefined)
        .finally(() => {
          running -= 1;
          inFlight.delete(id);
          pump();
        });
    }
  };

  const setLane = (lane: PrefetchLane, ids: readonly string[]) => {
    lanes[lane] = unique(ids);
    prune();
  };

  return {
    setVisible(ids) {
      setLane("visible", ids);
      pump();
    },
    prefetchVisible(ids) {
      setLane("visible", ids);
      enqueue(ids, true);
    },
    prefetchNudge(ids) {
      setLane("nudge", ids);
      enqueue(ids);
    },
  };
}
