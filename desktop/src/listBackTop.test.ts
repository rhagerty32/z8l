import assert from "node:assert/strict";
import test from "node:test";
import { backTopWanted } from "./listBackTop.ts";

const row = 52;

test("the control stays hidden until the list moves past ten rows", () => {
  assert.equal(backTopWanted(row * 10, row, false), false);
  assert.equal(backTopWanted(row * 10 + 1, row, false), true);
});

test("once shown, the control stays until the list is back inside eight rows", () => {
  assert.equal(backTopWanted(row * 9, row, true), true);
  assert.equal(backTopWanted(row * 8, row, true), false);
});

test("a bad row height never shows the control", () => {
  assert.equal(backTopWanted(800, 0, false), false);
  assert.equal(backTopWanted(Number.NaN, row, true), false);
});
