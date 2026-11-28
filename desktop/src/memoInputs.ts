/**
 * Remember the last answer for one set of inputs, compared by reference. Used for derived data that is
 * costly over thousands of threads (the listed conversations, sidebar counts).
 */

export type MemoInputs = readonly unknown[];

export function sameInputs(a: MemoInputs, b: MemoInputs): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** One answer. A call with different inputs replaces it. */
export function createLastValueMemo<T>() {
  let last: { inputs: MemoInputs; value: T } | null = null;
  const stats = { computed: 0, reused: 0 };
  return {
    stats,
    get(inputs: MemoInputs, compute: () => T): T {
      if (last && sameInputs(last.inputs, inputs)) {
        stats.reused += 1;
        return last.value;
      }
      const value = compute();
      stats.computed += 1;
      last = { inputs, value };
      return value;
    },
    reset() {
      last = null;
    },
  };
}

/** Several answers that share one set of inputs, by key. New inputs drop all of them. */
export function createKeyedMemo<T>() {
  let inputs: MemoInputs | null = null;
  let values = new Map<string, T>();
  const stats = { computed: 0, reused: 0 };
  return {
    stats,
    get(next: MemoInputs, key: string, compute: () => T): T {
      if (!inputs || !sameInputs(inputs, next)) {
        inputs = next;
        values = new Map();
      }
      if (values.has(key)) {
        stats.reused += 1;
        return values.get(key) as T;
      }
      const value = compute();
      stats.computed += 1;
      values.set(key, value);
      return value;
    },
    reset() {
      inputs = null;
      values = new Map();
    },
  };
}
