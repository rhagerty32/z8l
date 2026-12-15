import assert from "node:assert/strict";
import test from "node:test";
import { includeRow, threadOpenRange } from "./threadWindow.ts";

test("a short thread shows every row", () => {
  assert.deepEqual(threadOpenRange(4, 1, 6), { start: 0, end: 4 });
});

test("a long read thread shows the tail", () => {
  assert.deepEqual(threadOpenRange(20, -1, 6), { start: 14, end: 20 });
});

test("a long thread shows the first unread row when it is above the tail", () => {
  assert.deepEqual(threadOpenRange(20, 3, 6), { start: 3, end: 9 });
});

test("unread inside the tail still shows the tail", () => {
  assert.deepEqual(threadOpenRange(20, 16, 6), { start: 14, end: 20 });
});

test("a forward seam above the window is included", () => {
  assert.deepEqual(includeRow({ start: 14, end: 20 }, 4), { start: 4, end: 20 });
});

test("a missing seam does not change the window", () => {
  assert.deepEqual(includeRow({ start: 14, end: 20 }, -1), { start: 14, end: 20 });
});
