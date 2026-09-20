import test from "node:test";
import assert from "node:assert/strict";
import { stepPersonItem } from "./personPopoverNav.ts";

test("stepPersonItem wraps Tab and arrows around the list", () => {
  assert.equal(stepPersonItem(3, 0, "Tab"), 1);
  assert.equal(stepPersonItem(3, 2, "Tab"), 0);
  assert.equal(stepPersonItem(3, 0, "Tab", true), 2);
  assert.equal(stepPersonItem(3, 1, "ArrowDown"), 2);
  assert.equal(stepPersonItem(3, 0, "ArrowUp"), 2);
  assert.equal(stepPersonItem(3, 2, "ArrowRight"), 0);
  assert.equal(stepPersonItem(3, 0, "ArrowLeft"), 2);
  assert.equal(stepPersonItem(3, 1, "Home"), 0);
  assert.equal(stepPersonItem(3, 1, "End"), 2);
});

test("stepPersonItem starts at an end when nothing is active", () => {
  assert.equal(stepPersonItem(2, -1, "ArrowDown"), 0);
  assert.equal(stepPersonItem(2, -1, "ArrowUp"), 1);
  assert.equal(stepPersonItem(0, -1, "Tab"), -1);
});
