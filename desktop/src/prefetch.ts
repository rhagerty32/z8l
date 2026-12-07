/**
 * Which threads to warm after the selection moves with j/k. In the direction of
 * travel, the next `count` rows after the new selection. Moving from nothing, or to
 * a row that is not listed, prefetches nothing.
 */
export function nextPrefetchIDs(
  listedIDs: readonly string[],
  selectedID: string,
  previousID: string | null,
  count = 2,
): string[] {
  const at = listedIDs.indexOf(selectedID);
  if (at < 0) return [];
  const before = previousID === null ? -1 : listedIDs.indexOf(previousID);
  const step = before >= 0 && before > at ? -1 : 1;
  const out: string[] = [];
  for (let i = at + step; i >= 0 && i < listedIDs.length && out.length < count; i += step) {
    out.push(listedIDs[i]!);
  }
  return out;
}

/**
 * Debounced prefetch. Holding j sweeps through rows; only the row you stop on, and
 * the two after it, are fetched.
 */
export function createPrefetcher(options: {
  delayMs?: number;
  listed: () => readonly string[];
  fetch: (ids: string[]) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}) {
  const delay = options.delayMs ?? 120;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  return {
    schedule(selectedID: string, previousID: string | null) {
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        const ids = nextPrefetchIDs(options.listed(), selectedID, previousID);
        if (ids.length > 0) options.fetch(ids);
      }, delay);
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}

/**
 * Hover warm. Resting the pointer on a row for `delayMs` fetches that thread's full body, so a
 * click usually opens straight into the whole message. Sweeping across rows fetches nothing,
 * and a row whose body is already here is skipped. Main joins a fetch already in flight.
 */
export function createHoverPrefetcher(options: {
  delayMs?: number;
  needsBody: (id: string) => boolean;
  fetch: (ids: string[]) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}) {
  const delay = options.delayMs ?? 150;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let pending: string | null = null;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    pending = null;
  };
  return {
    enter(id: string) {
      if (pending === id) return;
      cancel();
      if (!options.needsBody(id)) return;
      pending = id;
      timer = setTimer(() => {
        timer = null;
        pending = null;
        if (!options.needsBody(id)) return;
        options.fetch([id]);
      }, delay);
    },
    leave(id: string) {
      if (pending === id) cancel();
    },
  };
}
