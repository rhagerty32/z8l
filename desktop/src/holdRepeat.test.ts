import assert from "node:assert/strict";
import test from "node:test";
import { HOLD_REPEAT_MS, acceptNavRepeat, resetNavRepeat } from "./holdRepeat.ts";

test("a fresh press always moves, however fast the taps come", () => {
  resetNavRepeat();
  assert.equal(acceptNavRepeat(1, false, 0), true);
  assert.equal(acceptNavRepeat(1, false, 10), true);
  assert.equal(acceptNavRepeat(-1, false, 20), true);
});

test("holding the key moves once per interval, not once per OS repeat", () => {
  resetNavRepeat();
  assert.equal(acceptNavRepeat(1, false, 0), true);
  // Repeats arriving every 16ms: only the ones a full interval past the last move land.
  const landed: number[] = [];
  for (let now = 16; now <= 320; now += 16) {
    if (acceptNavRepeat(1, true, now)) landed.push(now);
  }
  assert.deepEqual(landed, [64, 128, 192, 256, 320]);
  for (let i = 1; i < landed.length; i += 1) {
    assert.ok(landed[i] - landed[i - 1] >= HOLD_REPEAT_MS);
  }
});

test("a slow OS repeat rate passes through untouched", () => {
  resetNavRepeat();
  assert.equal(acceptNavRepeat(-1, false, 0), true);
  assert.equal(acceptNavRepeat(-1, true, 90), true);
  assert.equal(acceptNavRepeat(-1, true, 180), true);
});

test("the most recent direction wins when both keys are held", () => {
  resetNavRepeat();
  assert.equal(acceptNavRepeat(1, false, 0), true);
  assert.equal(acceptNavRepeat(1, true, 100), true);
  // K pressed while J is still held: K moves at once, J repeats stop moving.
  assert.equal(acceptNavRepeat(-1, false, 110), true);
  assert.equal(acceptNavRepeat(1, true, 200), false);
  assert.equal(acceptNavRepeat(-1, true, 200), true);
});

test("a repeat with no press before it does not move", () => {
  resetNavRepeat();
  assert.equal(acceptNavRepeat(1, true, 1000), false);
});
