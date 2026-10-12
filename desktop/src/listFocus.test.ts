import assert from "node:assert/strict";
import test from "node:test";
import { listFocusAction } from "./listFocus.ts";

const idle = {
  activeInRow: false,
  activeIsSelected: false,
  hadRowFocus: false,
  rowRemoved: false,
  focusLost: false,
  hasSelectedRow: true,
};

test("arrowing between rows follows the selection", () => {
  assert.equal(listFocusAction({ ...idle, activeInRow: true }), "focus-selected");
});

test("a focused selected row stays put", () => {
  assert.equal(listFocusAction({ ...idle, activeInRow: true, activeIsSelected: true }), "stay");
});

test("archive from a focused row lands on the next selected row", () => {
  assert.equal(
    listFocusAction({ ...idle, hadRowFocus: true, rowRemoved: true, focusLost: true }),
    "focus-selected",
  );
});

test("archive from the reading pane lands on the next row when focus falls away", () => {
  assert.equal(listFocusAction({ ...idle, rowRemoved: true, focusLost: true }), "focus-selected");
});

test("archive while the sidebar still holds focus leaves it there", () => {
  assert.equal(listFocusAction({ ...idle, rowRemoved: true, focusLost: false }), "stay");
});

test("archiving the last row lands on an empty-state control", () => {
  assert.equal(
    listFocusAction({
      ...idle,
      hadRowFocus: true,
      rowRemoved: true,
      focusLost: true,
      hasSelectedRow: false,
    }),
    "focus-landing",
  );
});

test("opening the mailbox does not steal focus", () => {
  assert.equal(listFocusAction({ ...idle, focusLost: true }), "stay");
});

test("a replaced row, such as after pin, gets focus back", () => {
  assert.equal(listFocusAction({ ...idle, hadRowFocus: true, focusLost: true }), "focus-selected");
});

test("moving the selection from the thread does not pull focus back to the list", () => {
  assert.equal(listFocusAction(idle), "stay");
});
