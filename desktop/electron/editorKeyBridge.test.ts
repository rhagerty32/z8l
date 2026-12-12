import assert from "node:assert/strict";
import test from "node:test";
import { swallowedEditorKey } from "./swallowedEditorKey.js";

const chord = {
  type: "keyDown",
  key: "ArrowUp",
  alt: true,
  meta: false,
  control: false,
  shift: false,
  repeat: false,
};

test("option-up and option-down are the chords macOS swallows", () => {
  assert.deepEqual(swallowedEditorKey(chord), { key: "ArrowUp", repeat: false });
  assert.deepEqual(swallowedEditorKey({ ...chord, key: "ArrowDown", repeat: true }), { key: "ArrowDown", repeat: true });
});

test("other chords stay with the page", () => {
  assert.equal(swallowedEditorKey({ ...chord, alt: false }), null);
  assert.equal(swallowedEditorKey({ ...chord, meta: true }), null);
  assert.equal(swallowedEditorKey({ ...chord, shift: true }), null);
  assert.equal(swallowedEditorKey({ ...chord, control: true }), null);
  assert.equal(swallowedEditorKey({ ...chord, key: "ArrowLeft" }), null);
  assert.equal(swallowedEditorKey({ ...chord, type: "keyUp" }), null);
});
