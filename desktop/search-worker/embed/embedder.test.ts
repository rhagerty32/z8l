import assert from "node:assert/strict";
import test from "node:test";
import { EMBED_MAX_BATCH, EMBED_TOKEN_BUDGET, planEmbedBatches } from "./embedder.ts";

test("full-size chunks split by padded-token budget, not by count", () => {
  // 32 chunks at ~350 tokens: one old-style run padded to 11,200 tokens (~943 MB peak RSS).
  const runs = planEmbedBatches(Array.from({ length: 32 }, () => 350));
  assert.ok(runs.length > 1);
  for (const run of runs) assert.ok(run.length * 350 <= EMBED_TOKEN_BUDGET, JSON.stringify(run));
  assert.equal(runs.flat().length, 32);
});

test("short texts still batch up to the count cap", () => {
  const runs = planEmbedBatches(Array.from({ length: 64 }, () => 20));
  assert.deepEqual(runs.map((run) => run.length), [EMBED_MAX_BATCH, EMBED_MAX_BATCH]);
});

test("length sorting keeps padding waste small and covers every index once", () => {
  const lengths = [512, 10, 500, 12, 480, 11, 90, 95];
  const runs = planEmbedBatches(lengths);
  assert.deepEqual([...runs.flat()].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const run of runs) {
    const longest = Math.max(...run.map((i) => lengths[i]!));
    assert.ok(run.length === 1 || longest * run.length <= EMBED_TOKEN_BUDGET);
  }
  // The three long chunks share one run (3 x 512 padded tokens fits the budget) and the
  // short ones another, instead of one run padded to 8 x 512.
  assert.equal(runs.length, 2);
});

test("a single item over budget still gets its own run", () => {
  assert.deepEqual(planEmbedBatches([5000]), [[0]]);
  assert.deepEqual(planEmbedBatches([]), []);
});
