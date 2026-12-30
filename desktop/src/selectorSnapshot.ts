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

const SHELL_LIVE_KEYS = ["settingsOpen", "google", "account", "uiPreview", "electron"] as const;

/**
 * Mailbox picks stay on the snapshot from when Settings opened.
 * Background sync must not repaint the shell under the modal.
 * Opening, closing, and sign-out still apply.
 */
export function holdShellPickEqual<T>(prev: T, next: T, settingsOpen: boolean): boolean {
  if (!settingsOpen) return shallowEqual(prev, next);
  if (typeof prev !== "object" || typeof next !== "object" || prev === null || next === null) {
    return Object.is(prev, next);
  }
  const left = prev as Record<string, unknown>;
  const right = next as Record<string, unknown>;
  if (left.settingsOpen === false || right.settingsOpen === false) return shallowEqual(prev, next);
  for (const key of SHELL_LIVE_KEYS) {
    if ((key in left || key in right) && !Object.is(left[key], right[key])) return false;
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
    /** Forget the cached snapshot: the selector now means something else (a different thread). */
    reset(): void {
      cache = null;
    },
    read(): T {
      const current = getState();
      const next = selector()(current);
      stats.selected += 1;
      // Recheck equality even when the store object is unchanged. A keep-alive
      // view can freeze a snapshot, then open again on that same store object.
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
