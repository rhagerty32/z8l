import assert from "node:assert/strict";
import test from "node:test";
import { BoundedCache, cachedPromise } from "./boundedCache.ts";

test("evicts the least recently used entry", () => {
  const cache = new BoundedCache<string, number>(2);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.get("a");
  cache.set("c", 3);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a"), 1);
  assert.equal(cache.get("c"), 3);
  assert.equal(cache.size, 2);
});

test("memo reuses a valid entry and recomputes a stale one", () => {
  const cache = new BoundedCache<string, { source: string; html: string }>(10);
  let runs = 0;
  const html = (source: string) =>
    cache.memo(
      "msg-1",
      (hit) => hit.source === source,
      () => {
        runs += 1;
        return { source, html: `<p>${source}</p>` };
      },
    );
  const first = html("hello");
  assert.equal(html("hello"), first);
  assert.equal(runs, 1);
  const edited = html("hello again");
  assert.notEqual(edited, first);
  assert.equal(runs, 2);
  assert.deepEqual({ hits: cache.hits, misses: cache.misses }, { hits: 1, misses: 2 });
});

test("cachedPromise shares one in-flight promise and bounds the cache", async () => {
  const cache = new BoundedCache<string, Promise<number>>(8);
  let runs = 0;
  const load = (key: string) =>
    cachedPromise(cache, key, async () => {
      runs += 1;
      return runs;
    });
  assert.equal(load("a"), load("a"));
  assert.equal(await load("a"), 1);
  for (let i = 0; i < 10; i++) await load(`k${i}`);
  assert.equal(cache.size, 8);
  assert.equal(cache.get("a"), undefined);
});

test("a rejected cachedPromise evicts itself so the next call retries", async () => {
  const cache = new BoundedCache<string, Promise<number>>(8);
  let runs = 0;
  const load = () =>
    cachedPromise(cache, "a", async () => {
      runs += 1;
      if (runs === 1) throw new Error("boom");
      return runs;
    });
  await assert.rejects(load(), /boom/);
  assert.equal(cache.size, 0);
  assert.equal(await load(), 2);
});

test("a late rejection does not evict the entry that replaced it", async () => {
  const cache = new BoundedCache<string, Promise<number>>(1);
  let rejectFirst!: (error: Error) => void;
  const first = cachedPromise(
    cache,
    "a",
    () => new Promise<number>((_resolve, reject) => (rejectFirst = reject)),
  );
  // Evict "a" (limit 1), then cache a fresh value under the same key.
  await cachedPromise(cache, "b", async () => 2);
  const replacement = cachedPromise(cache, "a", async () => 3);
  rejectFirst(new Error("late failure"));
  await assert.rejects(first, /late failure/);
  assert.equal(cache.get("a"), replacement);
  assert.equal(await replacement, 3);
});

test("the weight bound evicts oldest until retained chars fit", () => {
  const cache = new BoundedCache<string, string>(100, {
    maxWeight: 10,
    weight: (value) => value.length,
  });
  cache.set("a", "12345");
  cache.set("b", "12345");
  cache.set("c", "12345");
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.weight, 10);
  assert.equal(cache.size, 2);
});

test("a single entry over the weight bound is kept, and replacing reweighs", () => {
  const cache = new BoundedCache<string, string>(100, {
    maxWeight: 4,
    weight: (value) => value.length,
  });
  cache.set("big", "12345678");
  assert.equal(cache.get("big"), "12345678");
  cache.set("big", "12");
  assert.equal(cache.weight, 2);
  cache.delete("big");
  assert.equal(cache.weight, 0);
});
