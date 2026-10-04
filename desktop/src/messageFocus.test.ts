import assert from "node:assert/strict";
import test from "node:test";
import { stepMessageIndex } from "./messageFocus.ts";

test("message focus starts at the top for next and the bottom for previous", () => {
  assert.equal(stepMessageIndex(0, -1, 1), -1);
  assert.equal(stepMessageIndex(4, -1, 1), 0);
  assert.equal(stepMessageIndex(4, -1, -1), 3);
});

test("message focus clamps at the ends of the thread", () => {
  assert.equal(stepMessageIndex(4, 0, -1), 0);
  assert.equal(stepMessageIndex(4, 3, 1), 3);
  assert.equal(stepMessageIndex(4, 1, 1), 2);
  assert.equal(stepMessageIndex(4, 2, -1), 1);
});
