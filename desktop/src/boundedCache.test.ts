import assert from "node:assert/strict";
import test from "node:test";
import { BoundedCache } from "./boundedCache.ts";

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
