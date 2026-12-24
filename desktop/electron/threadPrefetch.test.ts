import assert from "node:assert/strict";
import test from "node:test";
import { createThreadPrefetchQueue, PREFETCH_CONCURRENCY } from "./threadPrefetch.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

test("prefetch skips threads that are already warm before they consume a slot", async () => {
  const started: string[] = [];
  const warm = new Set(["a", "b", "c", "d", "e", "f"]);
  const queue = createThreadPrefetchQueue({
    isWarm: (id) => warm.has(id),
    hydrate: async (id) => {
      started.push(id);
    },
  });
  queue.prefetchVisible(["a", "b", "c", "d", "e", "f", "g", "h"]);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(started, ["g", "h"]);
});

test("three hydrates run at once and a later visible batch drops stale queued ids", async () => {
  assert.equal(PREFETCH_CONCURRENCY, 5);
  const gates = new Map<string, ReturnType<typeof deferred>>();
  const started: string[] = [];
  const finished: string[] = [];
  const queue = createThreadPrefetchQueue({
    concurrency: 3,
    isWarm: () => false,
    hydrate: async (id) => {
      started.push(id);
      const gate = deferred();
      gates.set(id, gate);
      await gate.promise;
      finished.push(id);
    },
  });
  const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  queue.prefetchVisible(["a", "b", "c", "d", "e", "f"]);
  await flush();
  assert.deepEqual(started, ["a", "b", "c"]);
  queue.prefetchVisible(["x", "y"]);
  await flush();
  assert.deepEqual(started, ["a", "b", "c"]);
  gates.get("a")!.resolve();
  await flush();
  assert.ok(started.includes("x") || started.includes("y"));
  assert.ok(!started.includes("d"));
  assert.ok(!started.includes("e"));
  assert.ok(!started.includes("f"));
  for (const gate of gates.values()) gate.resolve();
  await flush();
});

test("scrolling away before hydrates start cancels the stale visible batch", async () => {
  const started: string[] = [];
  const queue = createThreadPrefetchQueue({
    concurrency: 1,
    isWarm: () => false,
    hydrate: async (id) => {
      started.push(id);
    },
  });
  queue.setVisible(["a", "b", "c"]);
  await Promise.resolve();
  assert.deepEqual(started, []);
  queue.prefetchVisible(["d", "e"]);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(started, ["d", "e"]);
});

test("j/k nudge ids stay queued when the viewport set is replaced", async () => {
  const gates = new Map<string, ReturnType<typeof deferred>>();
  const started: string[] = [];
  const queue = createThreadPrefetchQueue({
    concurrency: 1,
    isWarm: () => false,
    hydrate: async (id) => {
      started.push(id);
      const gate = deferred();
      gates.set(id, gate);
      await gate.promise;
    },
  });
  const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  queue.prefetchVisible(["a"]);
  await flush();
  queue.prefetchNudge(["n1", "n2"]);
  queue.setVisible([]);
  gates.get("a")!.resolve();
  await flush();
  for (const gate of gates.values()) gate.resolve();
  await flush();
  assert.ok(started.includes("n1"));
  assert.ok(started.includes("n2"));
  assert.ok(!started.includes("v1"));
});
