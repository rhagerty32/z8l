import assert from "node:assert/strict";
import test from "node:test";
import { menuMoveDelta, menuTypeaheadIndex, menuTypeaheadKey } from "./menuTypeahead.ts";

const labels = ["Pin", "Mute notifications", "Archive", "Mark as unread", "Delete"];

test("j and k move, and other letters stay available for typeahead", () => {
  assert.equal(menuMoveDelta("j"), 1);
  assert.equal(menuMoveDelta("K"), -1);
  assert.equal(menuMoveDelta("ArrowDown"), 1);
  assert.equal(menuMoveDelta("ArrowUp"), -1);
  assert.equal(menuMoveDelta("j", { meta: true }), null);
  assert.equal(menuMoveDelta("j", { shift: true }), null);
  assert.equal(menuTypeaheadKey("j"), null);
  assert.equal(menuTypeaheadKey("P"), "p");
  assert.equal(menuTypeaheadKey("p", { alt: true }), null);
});

test("typeahead jumps to the next label with that prefix and wraps", () => {
  assert.equal(menuTypeaheadIndex(labels, 0, "a"), 2);
  assert.equal(menuTypeaheadIndex(labels, 2, "a"), 2);
  assert.equal(menuTypeaheadIndex(labels, 4, "p"), 0);
  assert.equal(menuTypeaheadIndex(labels, 0, "mu"), 1);
  assert.equal(menuTypeaheadIndex(labels, 0, "z"), -1);
});
