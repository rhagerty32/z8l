export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(right, key) || !Object.is(left[key], right[key])) return false;
  }
  return true;
}

/**
 * Snapshot reader for a selector over an external store. It returns the previous value when the new one
 * is "equal", so `useSyncExternalStore` sees a stable snapshot and the component does not re-render.
 */
export function createSelectorReader<S, T>(
  getState: () => S,
  selector: () => (s: S) => T,
  isEqual: () => (a: T, b: T) => boolean,
) {
  let cache: { state: S; value: T } | null = null;
  const stats = { selected: 0, kept: 0 };
  return {
    stats,
    read(): T {
      const current = getState();
      if (cache && cache.state === current) return cache.value;
      const next = selector()(current);
      stats.selected += 1;
      if (cache && isEqual()(cache.value, next)) {
        stats.kept += 1;
        cache = { state: current, value: cache.value };
        return cache.value;
      }
      cache = { state: current, value: next };
      return next;
    },
  };
}
