/**
 * Which threads to warm after the selection moves with j/k. In the direction of
 * travel, the next `count` rows after the new selection, plus the row behind it.
 * Moving from nothing, or to a row that is not listed, prefetches nothing.
 */
export const PREFETCH_AHEAD = 4;

export function nextPrefetchIDs(
  listedIDs: readonly string[],
  selectedID: string,
  previousID: string | null,
  count = PREFETCH_AHEAD,
): string[] {
  const at = listedIDs.indexOf(selectedID);
  if (at < 0) return [];
  const before = previousID === null ? -1 : listedIDs.indexOf(previousID);
  const step = before >= 0 && before > at ? -1 : 1;
  const out: string[] = [];
  for (let i = at + step; i >= 0 && i < listedIDs.length && out.length < count; i += step) {
    out.push(listedIDs[i]!);
  }
  const behind = at - step;
  if (behind >= 0 && behind < listedIDs.length) {
    const id = listedIDs[behind]!;
    if (!out.includes(id)) out.push(id);
  }
  const above = listedIDs[at - 1];
  const below = listedIDs[at + 1];
  if (above && !out.includes(above)) out.push(above);
  if (below && !out.includes(below)) out.push(below);
  return out;
}

/**
 * Debounced prefetch. Holding j sweeps through rows; only the row you stop on, and
 * the rows after it, are fetched.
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
/** Pointer dwell before a hover warm. Short enough to beat a click, long enough to ignore a sweep. */
export const HOVER_PREFETCH_DELAY_MS = 90;
/** Fast scrolling must not start a Gmail fetch for every row the pointer crosses. */
export const HOVER_PREFETCH_MIN_INTERVAL_MS = 160;

export function createHoverPrefetcher(options: {
  delayMs?: number;
  minIntervalMs?: number;
  needsBody: (id: string) => boolean;
  fetch: (ids: string[]) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}) {
  const delay = options.delayMs ?? HOVER_PREFETCH_DELAY_MS;
  const minInterval = options.minIntervalMs ?? HOVER_PREFETCH_MIN_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let pending: string | null = null;
  let lastFetchAt = 0;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    pending = null;
  };
  const arm = (id: string, wait: number) => {
    timer = setTimer(() => {
      timer = null;
      if (pending !== id) return;
      if (!options.needsBody(id)) {
        pending = null;
        return;
      }
      const since = now() - lastFetchAt;
      if (lastFetchAt > 0 && since < minInterval) {
        arm(id, minInterval - since);
        return;
      }
      pending = null;
      lastFetchAt = now();
      options.fetch([id]);
    }, wait);
  };
  return {
    enter(id: string) {
      if (pending === id) return;
      cancel();
      if (!options.needsBody(id)) return;
      pending = id;
      arm(id, delay);
    },
    leave(id: string) {
      if (pending === id) cancel();
    },
  };
}

/** Safety cap so a tall window cannot enqueue unbounded Gmail work. A typical viewport is ~15 rows. */
export const VISIBLE_PREFETCH_CAP = 40;

/** Dwell before warming rows that stayed in the viewport. Fast scrolling fetches nothing. */
export const VISIBLE_PREFETCH_DELAY_MS = 1200;

/**
 * Rows actually in the sidebar viewport: pinned only when that grid is on screen, then the
 * unpinned rows whose indexes fall in `viewport` (no overscan). Off-screen pinned rows and
 * virtualized overscan rows are left out so they cannot starve the visible ones.
 */
export function visibleViewportIDs(
  pinned: readonly string[],
  rest: readonly string[],
  viewport: { start: number; end: number },
  pinsVisible: boolean,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  if (pinsVisible) {
    for (const id of pinned) push(id);
  }
  const start = Math.max(0, viewport.start);
  const end = Math.min(rest.length, Math.max(start, viewport.end));
  for (let i = start; i < end; i++) push(rest[i]);
  return out;
}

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
 * `want` is called as soon as the viewport changes so main can drop queued off-screen
 * rows; `fetch` runs only after the list has sat still for `delayMs`.
 */
export function createVisiblePrefetcher(options: {
  delayMs?: number;
  cap?: number;
  needs: (id: string) => boolean;
  fetch: (ids: string[]) => void;
  want?: (ids: readonly string[]) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}) {
  const delay = options.delayMs ?? VISIBLE_PREFETCH_DELAY_MS;
  const cap = options.cap ?? VISIBLE_PREFETCH_CAP;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let pending: readonly string[] = [];
  const fire = (ids: readonly string[]) => {
    const batch = visiblePrefetchIDs(ids, options.needs, cap);
    options.fetch(batch);
  };
  return {
    schedule(ids: readonly string[]) {
      pending = ids;
      options.want?.(ids);
      if (timer !== null) clearTimer(timer);
      if (ids.length === 0) {
        timer = null;
        options.fetch([]);
        return;
      }
      timer = setTimer(() => {
        timer = null;
        fire(pending);
      }, delay);
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending = [];
      options.want?.([]);
    },
  };
}
