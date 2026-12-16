import assert from "node:assert/strict";
import test from "node:test";
import { forwardChildSortTimes } from "./forwardUnreadSort.ts";

const parent = {
  id: "parent",
  lastMessageAt: "2026-12-14T21:20:08.000Z",
};

test("a newer subthread lifts the parent even when the subthread is read", () => {
  const child = {
    id: "child",
    forwardParentID: "parent",
    lastMessageAt: "2026-12-16T19:57:30.000Z",
  };
  const times = forwardChildSortTimes([parent, child]);
  assert.equal(times.get("parent"), Date.parse("2026-12-16T19:57:30.000Z"));
});

test("the newest of several subthreads is the one that counts", () => {
  const older = {
    id: "older",
    forwardParentID: "parent",
    lastMessageAt: "2026-12-15T19:06:47.000Z",
  };
  const newer = {
    id: "newer",
    forwardParentID: "parent",
    lastMessageAt: "2026-12-16T19:57:30.000Z",
  };
  const times = forwardChildSortTimes([parent, older, newer]);
  assert.equal(times.get("parent"), Date.parse("2026-12-16T19:57:30.000Z"));
});

test("a thread with no subthread has no pair time", () => {
  assert.equal(forwardChildSortTimes([parent]).has("parent"), false);
});
