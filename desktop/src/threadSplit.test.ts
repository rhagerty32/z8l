import assert from "node:assert/strict";
import test from "node:test";
import { clampSplitRatio, readSplitRatio } from "./threadSplit.ts";

test("clampSplitRatio respects 280px panes", () => {
  assert.equal(clampSplitRatio(0.5, 800), 0.5);
  assert.ok(clampSplitRatio(0.01, 800) > 0.3);
  assert.equal(clampSplitRatio(0.5, 400), 0.5);
});

test("readSplitRatio falls back and clamps", () => {
  assert.equal(readSplitRatio("nope"), 0.5);
  assert.equal(readSplitRatio(0.05), 0.2);
  assert.equal(readSplitRatio(0.99), 0.8);
});
