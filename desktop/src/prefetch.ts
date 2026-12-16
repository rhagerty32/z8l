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

/** How many on-screen rows to warm in one background batch. */
export const VISIBLE_PREFETCH_CAP = 6;

/**
 * The first `cap` ids that still need a body, in list order. Duplicates are skipped.
 * The row that is already open is the caller's job to leave out.
 */
export function visiblePrefetchIDs(
  ids: readonly string[],
  needs: (id: string) => boolean,
  cap = VISIBLE_PREFETCH_CAP,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id) || !needs(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Debounced warm of the rows on screen. A fling through the list fetches nothing.
 * The batch that remains after `delayMs` is capped and sent at background priority.
 */
export function createVisiblePrefetcher(options: {
  delayMs?: number;
  cap?: number;
  needs: (id: string) => boolean;
  fetch: (ids: string[]) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}) {
  const delay = options.delayMs ?? 180;
  const cap = options.cap ?? VISIBLE_PREFETCH_CAP;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  return {
    schedule(ids: readonly string[]) {
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        const batch = visiblePrefetchIDs(ids, options.needs, cap);
        if (batch.length > 0) options.fetch(batch);
      }, delay);
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
