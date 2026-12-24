import assert from "node:assert/strict";
import test from "node:test";
import { createSpaceSyncProgressGate, shouldReportSpaceSyncProgress } from "./spaceSyncProgress.js";

test("space sync progress reports only when done or total changes", () => {
  assert.equal(shouldReportSpaceSyncProgress(null, { done: 1, total: 4 }), true);
  assert.equal(shouldReportSpaceSyncProgress({ done: 1, total: 4 }, { done: 1, total: 4 }), false);
  assert.equal(shouldReportSpaceSyncProgress({ done: 1, total: 4 }, { done: 2, total: 4 }), true);
  assert.equal(shouldReportSpaceSyncProgress({ done: 4, total: 4 }, { done: 0, total: 0 }), true);
  assert.equal(shouldReportSpaceSyncProgress(null, { done: 0, total: 0 }), false);
});

test("space sync progress gate drops no-op ticks for the same Space", () => {
  const gate = createSpaceSyncProgressGate();
  assert.equal(gate.shouldSend("space-a", 1, 10), true);
  assert.equal(gate.shouldSend("space-a", 1, 10), false);
  assert.equal(gate.shouldSend("space-a", 2, 10), true);
  assert.equal(gate.shouldSend("space-b", 1, 10), true);
  assert.equal(gate.shouldSend("space-a", 0, 0), true);
  assert.equal(gate.shouldSend("space-a", 0, 0), false);
});
