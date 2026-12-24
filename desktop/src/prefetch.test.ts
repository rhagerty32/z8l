import assert from "node:assert/strict";
import test from "node:test";
import {
  createPrefetcher,
  createVisiblePrefetcher,
  nextPrefetchIDs,
  visiblePrefetchIDs,
  visibleViewportIDs,
  VISIBLE_PREFETCH_CAP,
  VISIBLE_PREFETCH_DELAY_MS,
} from "./prefetch.ts";

const ids = ["a", "b", "c", "d", "e"];

test("j prefetches the four rows below plus the row behind, k the four above plus behind", () => {
  assert.deepEqual(nextPrefetchIDs(ids, "b", "a"), ["c", "d", "e", "a"]);
  assert.deepEqual(nextPrefetchIDs(ids, "d", "e"), ["c", "b", "a", "e"]);
});

test("arrow selection always warms the thread above and below", () => {
  assert.deepEqual(nextPrefetchIDs(ids, "c", "b").filter((id) => id === "b" || id === "d").sort(), ["b", "d"]);
  assert.deepEqual(nextPrefetchIDs(ids, "c", "d").filter((id) => id === "b" || id === "d").sort(), ["b", "d"]);
  assert.ok(nextPrefetchIDs(ids, "a", null).includes("b"));
  assert.ok(nextPrefetchIDs(ids, "e", "d").includes("d"));
});

test("it stops at the ends of the list and with no known direction goes down", () => {
  assert.deepEqual(nextPrefetchIDs(ids, "d", "c"), ["e", "c"]);
  assert.deepEqual(nextPrefetchIDs(ids, "a", "b"), ["b"]);
  assert.deepEqual(nextPrefetchIDs(ids, "a", null), ["b", "c", "d", "e"]);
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
  assert.deepEqual(fetched, [["e", "c"]]);
});

test("hovering a row warms its body once after the pointer rests", async () => {
  const { createHoverPrefetcher, HOVER_PREFETCH_DELAY_MS } = await import("./prefetch.ts");
  assert.ok(HOVER_PREFETCH_DELAY_MS >= 80 && HOVER_PREFETCH_DELAY_MS <= 100);
  const timers = new Map<number, () => void>();
  let next = 0;
  const fetched: string[][] = [];
  const loaded = new Set<string>(["done"]);
  const delays: number[] = [];
  const p = createHoverPrefetcher({
    needsBody: (id) => !loaded.has(id),
    fetch: (ids) => fetched.push(ids),
    setTimer: (fn, ms) => {
      delays.push(ms);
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
  assert.ok(delays.every((ms) => ms >= 80 && ms <= 100));
});

test("hover prefetch cancels on leave and rate-limits a fast sweep", async () => {
  const { createHoverPrefetcher } = await import("./prefetch.ts");
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  const fetched: string[][] = [];
  let now = 1_000;
  const p = createHoverPrefetcher({
    needsBody: () => true,
    fetch: (ids) => fetched.push(ids),
    now: () => now,
    minIntervalMs: 150,
    setTimer: (fn, ms) => {
      timers.set(next, { fn, ms });
      return next++;
    },
    clearTimer: (h) => timers.delete(h as number),
  });
  const fireDue = () => {
    const due = [...timers.entries()];
    timers.clear();
    for (const [, timer] of due) timer.fn();
  };
  p.enter("a");
  p.leave("a");
  fireDue();
  assert.deepEqual(fetched, []);
  p.enter("b");
  fireDue();
  assert.deepEqual(fetched, [["b"]]);
  now = 1_050;
  p.enter("c");
  fireDue();
  assert.deepEqual(fetched, [["b"]], "a second hover inside the rate window waits");
  now = 1_200;
  fireDue();
  assert.deepEqual(fetched, [["b"], ["c"]]);
});

test("visible prefetch keeps every viewport row that still needs a body", () => {
  const needs = new Set(["b", "c", "d", "e", "f", "g", "h"]);
  assert.deepEqual(
    visiblePrefetchIDs(["a", "b", "b", "c", "d", "e"], (id) => needs.has(id), 2),
    ["b", "c"],
  );
  assert.deepEqual(visiblePrefetchIDs(["a"], () => false), []);
  const viewport = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10"];
  assert.deepEqual(
    visiblePrefetchIDs(viewport, () => true),
    viewport,
  );
  assert.ok(VISIBLE_PREFETCH_CAP > 6);
});

test("already-warmed rows do not starve later visible rows", () => {
  const warm = new Set(["pin-a", "pin-b", "over-1", "over-2", "over-3", "over-4"]);
  const ids = ["pin-a", "pin-b", "over-1", "over-2", "over-3", "over-4", "view-1", "view-2", "view-3"];
  assert.deepEqual(
    visiblePrefetchIDs(ids, (id) => !warm.has(id)),
    ["view-1", "view-2", "view-3"],
  );
});

test("visible viewport ids skip off-screen pinned and overscan rows", () => {
  const pinned = ["pin-a", "pin-b"];
  const rest = ["over-above", "v1", "v2", "v3", "over-below"];
  assert.deepEqual(
    visibleViewportIDs(pinned, rest, { start: 1, end: 4 }, false),
    ["v1", "v2", "v3"],
  );
  assert.deepEqual(
    visibleViewportIDs(pinned, rest, { start: 1, end: 4 }, true),
    ["pin-a", "pin-b", "v1", "v2", "v3"],
  );
  assert.deepEqual(visibleViewportIDs(pinned, rest, { start: 0, end: 0 }, false), []);
});

test("a moving list fetches once, for the rows still on screen", () => {
  const timers: (() => void)[] = [];
  const fetched: string[][] = [];
  const wanted: string[][] = [];
  const loaded = new Set<string>();
  const p = createVisiblePrefetcher({
    needs: (id) => !loaded.has(id),
    fetch: (batch) => fetched.push(batch),
    want: (ids) => wanted.push([...ids]),
    cap: 2,
    setTimer: (fn) => timers.push(fn) - 1,
    clearTimer: (h) => {
      timers[h as number] = () => undefined;
    },
  });
  p.schedule(["a", "b", "c"]);
  p.schedule(["c", "d", "e"]);
  loaded.add("c");
  for (const fire of timers) fire();
  assert.deepEqual(wanted, [
    ["a", "b", "c"],
    ["c", "d", "e"],
  ]);
  assert.deepEqual(fetched, [["d", "e"]]);
});

test("visible dwell is short enough to beat a pause and cancels on scroll", () => {
  assert.ok(VISIBLE_PREFETCH_DELAY_MS >= 150 && VISIBLE_PREFETCH_DELAY_MS <= 250);
  const delays: number[] = [];
  const timers: (() => void)[] = [];
  const fetched: string[][] = [];
  const p = createVisiblePrefetcher({
    needs: () => true,
    fetch: (batch) => fetched.push(batch),
    setTimer: (fn, ms) => {
      delays.push(ms);
      timers.push(fn);
      return timers.length - 1;
    },
    clearTimer: (h) => {
      timers[h as number] = () => undefined;
    },
  });
  p.schedule(["a", "b"]);
  assert.equal(delays[0], VISIBLE_PREFETCH_DELAY_MS);
  p.schedule(["c"]);
  assert.equal(fetched.length, 0, "a fling replaces the dwell instead of fetching");
  for (const fire of timers) fire();
  assert.deepEqual(fetched, [["c"]]);
});

test("scrolling away cancels the pending fetch and tells main the new wanted set", () => {
  const timers: (() => void)[] = [];
  const fetched: string[][] = [];
  const wanted: string[][] = [];
  const p = createVisiblePrefetcher({
    needs: () => true,
    fetch: (batch) => fetched.push(batch),
    want: (ids) => wanted.push([...ids]),
    setTimer: (fn) => timers.push(fn) - 1,
    clearTimer: (h) => {
      timers[h as number] = () => undefined;
    },
  });
  p.schedule(["a", "b"]);
  p.schedule(["c", "d", "e", "f", "g", "h", "i"]);
  for (const fire of timers) fire();
  assert.deepEqual(fetched, [["c", "d", "e", "f", "g", "h", "i"]]);
  p.schedule([]);
  assert.deepEqual(fetched.at(-1), []);
  assert.deepEqual(wanted.at(-1), []);
});
