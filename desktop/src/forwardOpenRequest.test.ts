import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeForwardClose,
  consumeForwardOpen,
  getForwardNavigation,
  requestForwardClose,
  requestForwardOpen,
  retainForwardNav,
  sameForwardSources,
} from "./forwardOpenRequest.ts";

test("the same forwarded letter matches in either id order", () => {
  assert.equal(sameForwardSources(["b", "a"], ["a", "b"]), true);
  assert.equal(sameForwardSources(["a"], ["a", "b"]), false);
});

test("a close request cancels a pending open for the same thread", () => {
  requestForwardOpen("parent", ["m1"]);
  requestForwardClose("parent");
  assert.equal(consumeForwardOpen("parent"), null);
  assert.equal(consumeForwardClose("parent"), true);
  assert.deepEqual(getForwardNavigation(), { open: null, closeParentID: null });
});

test("selecting another thread drops a pending subthread open", () => {
  requestForwardOpen("parent", ["m1"]);
  retainForwardNav("other");
  assert.equal(consumeForwardOpen("parent"), null);
});

test("an open request cancels a pending close", () => {
  requestForwardClose("parent");
  requestForwardOpen("parent", ["m1"]);
  assert.equal(consumeForwardClose("parent"), false);
  assert.deepEqual(consumeForwardOpen("parent"), ["m1"]);
});
