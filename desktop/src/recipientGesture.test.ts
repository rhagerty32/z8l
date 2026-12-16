import assert from "node:assert/strict";
import test from "node:test";
import { recipientHeaderShouldClose } from "./recipientGesture.ts";

test("a people-list press keeps the recipient block open", () => {
  assert.equal(
    recipientHeaderShouldClose({ held: true, dragging: false, focus: "outside" }),
    false,
  );
});

test("a chip drag keeps the recipient block open", () => {
  assert.equal(
    recipientHeaderShouldClose({ held: false, dragging: true, focus: "outside" }),
    false,
  );
});

test("focus inside the block, the list, or a mention menu keeps it open", () => {
  for (const focus of ["header", "typeahead", "menu"] as const) {
    assert.equal(recipientHeaderShouldClose({ held: false, dragging: false, focus }), false);
  }
});

test("focus outside the block closes it", () => {
  assert.equal(
    recipientHeaderShouldClose({ held: false, dragging: false, focus: "outside" }),
    true,
  );
});
