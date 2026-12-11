import test from "node:test";
import assert from "node:assert/strict";
import { emptyThreadTrail, rememberThread, stepThreadBack, stepThreadForward } from "./threadTrail.ts";

test("opening another thread keeps the one you left, and a new open drops the forward list", () => {
  let trail = emptyThreadTrail();
  trail = rememberThread(trail, "a", "b");
  trail = rememberThread(trail, "b", "c");
  const back = stepThreadBack(trail, "c");
  assert.equal(back?.id, "b");
  const again = stepThreadBack(back!.trail, "b");
  assert.equal(again?.id, "a");
  const forward = stepThreadForward(again!.trail, "a");
  assert.equal(forward?.id, "b");
  const branched = rememberThread(forward!.trail, "b", "d");
  assert.deepEqual(branched.forward, []);
  assert.equal(stepThreadBack(branched, "d")?.id, "b");
});

test("the same thread, or the first open, does not grow the trail", () => {
  const trail = rememberThread(rememberThread(emptyThreadTrail(), null, "a"), "a", "a");
  assert.equal(stepThreadBack(trail, "a"), null);
  assert.equal(stepThreadForward(trail, "a"), null);
});
