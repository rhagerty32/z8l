import assert from "node:assert/strict";
import test from "node:test";
import { createPrefetcher, nextPrefetchIDs } from "./prefetch.ts";

const ids = ["a", "b", "c", "d", "e"];

test("j prefetches the two rows below, k the two above", () => {
  assert.deepEqual(nextPrefetchIDs(ids, "b", "a"), ["c", "d"]);
  assert.deepEqual(nextPrefetchIDs(ids, "d", "e"), ["c", "b"]);
});

test("it stops at the ends of the list and with no known direction goes down", () => {
  assert.deepEqual(nextPrefetchIDs(ids, "d", "c"), ["e"]);
  assert.deepEqual(nextPrefetchIDs(ids, "a", "b"), []);
  assert.deepEqual(nextPrefetchIDs(ids, "a", null), ["b", "c"]);
  assert.deepEqual(nextPrefetchIDs(ids, "zzz", "a"), []);
});

test("holding j fetches once, for the row you stop on", () => {
  const timers: (() => void)[] = [];
  const fetched: string[][] = [];
  const p = createPrefetcher({
    listed: () => ids,
    fetch: (batch) => fetched.push(batch),
    setTimer: (fn) => timers.push(fn) - 1,
    clearTimer: (h) => {
      timers[h as number] = () => undefined;
    },
  });
  p.schedule("b", "a");
  p.schedule("c", "b");
  p.schedule("d", "c");
  for (const fire of timers) fire();
  assert.deepEqual(fetched, [["e"]]);
});

test("hovering a row warms its body once after the pointer rests", async () => {
  const { createHoverPrefetcher } = await import("./prefetch.ts");
  const timers = new Map<number, () => void>();
  let next = 0;
  const fetched: string[][] = [];
  const loaded = new Set<string>(["done"]);
  const p = createHoverPrefetcher({
    needsBody: (id) => !loaded.has(id),
    fetch: (ids) => fetched.push(ids),
    setTimer: (fn) => {
      timers.set(next, fn);
      return next++;
    },
    clearTimer: (h) => timers.delete(h as number),
  });
  const fireAll = () => {
    const fns = [...timers.values()];
    timers.clear();
    for (const fn of fns) fn();
  };
  // Sweep across a, b: only the row the pointer rests on is fetched.
  p.enter("a");
  p.enter("b");
  fireAll();
  assert.deepEqual(fetched, [["b"]]);
  // Leaving before the dwell cancels.
  p.enter("c");
  p.leave("c");
  fireAll();
  assert.deepEqual(fetched, [["b"]]);
  // Already loaded: nothing.
  p.enter("done");
  fireAll();
  assert.deepEqual(fetched, [["b"]]);
  // Body arrived while the pointer rested: the timer does not fetch.
  p.enter("e");
  loaded.add("e");
  fireAll();
  assert.deepEqual(fetched, [["b"]]);
});
