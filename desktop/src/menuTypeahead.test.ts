import assert from "node:assert/strict";
import test from "node:test";
import { menuTypeaheadIndex } from "./menuTypeahead.ts";

const labels = ["Pin", "Mute notifications", "Archive", "Mark as unread", "Delete"];

test("typeahead jumps to the next label with that prefix and wraps", () => {
  assert.equal(menuTypeaheadIndex(labels, 0, "a"), 2);
  assert.equal(menuTypeaheadIndex(labels, 2, "a"), 2);
  assert.equal(menuTypeaheadIndex(labels, 4, "p"), 0);
  assert.equal(menuTypeaheadIndex(labels, 0, "mu"), 1);
  assert.equal(menuTypeaheadIndex(labels, 0, "z"), -1);
});
