/**
 * Trailing-edge coalescing for work that used to run on every keystroke
 * (serializing the composer editor to HTML, then forcing a layout read to
 * resize it). Calls collapse into one run `delayMs` after the last call,
 * but never wait longer than `maxWaitMs` from the first call in a burst, so
 * continuous typing still syncs periodically. `flush()` runs pending work
 * now — send, schedule, blur and unmount must never read a stale draft.
 */

export type CoalesceTimers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export type CoalescedCall = {
  schedule: () => void;
  /** Run pending work synchronously. Returns true when work ran. */
  flush: () => boolean;
  /** Drop pending work without running it (discard, session switch). */
  cancel: () => void;
  pending: () => boolean;
};

export function createCoalescedCall(
  fn: () => void,
  options: {
    delayMs: number;
    maxWaitMs?: number;
    timers?: CoalesceTimers;
    now?: () => number;
  },
): CoalescedCall {
  const timers: CoalesceTimers = options.timers ?? {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const now = options.now ?? Date.now;
  const maxWaitMs = options.maxWaitMs ?? Number.POSITIVE_INFINITY;
  let handle: unknown = null;
  let firstAt: number | null = null;

  const clearTimer = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };

  const run = () => {
    clearTimer();
    firstAt = null;
    fn();
  };

  return {
    schedule() {
      const at = now();
      if (firstAt === null) firstAt = at;
      clearTimer();
      const wait = Math.max(0, Math.min(options.delayMs, firstAt + maxWaitMs - at));
      handle = timers.set(run, wait);
    },
    flush() {
      if (firstAt === null) return false;
      run();
      return true;
    },
    cancel() {
      clearTimer();
      firstAt = null;
    },
    pending() {
      return firstAt !== null;
    },
  };
}
