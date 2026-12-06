import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_THREAD_MULTI_SELECT,
  clearThreadMultiSelect,
  commandClickSelection,
  extendSelection,
  getThreadMultiSelect,
  nextFocusAfterRemoval,
  plainClickSelection,
  pruneSelection,
  selectAllVisible,
  setThreadMultiSelect,
  shiftClickSelection,
  toggleRow,
} from "./threadMultiSelect.ts";

const visible = ["a", "b", "c", "d", "e"];

test("X toggles the focused row and sets the extend anchor", () => {
  const once = toggleRow(EMPTY_THREAD_MULTI_SELECT, "b");
  assert.deepEqual(once, { ids: ["b"], anchor: "b" });
  const twice = toggleRow(once, "b");
  assert.deepEqual(twice, EMPTY_THREAD_MULTI_SELECT);
  const added = toggleRow(once, "d");
  assert.deepEqual(added.ids, ["b", "d"]);
  assert.equal(added.anchor, "d");
});

test("shift extend adds the focused row and the next or previous row", () => {
  const down = extendSelection(EMPTY_THREAD_MULTI_SELECT, visible, "b", 1);
  assert.deepEqual(down.selection.ids, ["b", "c"]);
  assert.equal(down.selection.anchor, "b");
  assert.equal(down.focusId, "c");

  const again = extendSelection(down.selection, visible, down.focusId, 1);
  assert.deepEqual(again.selection.ids, ["b", "c", "d"]);
  assert.equal(again.focusId, "d");
  assert.equal(again.selection.anchor, "b");

  const up = extendSelection(again.selection, visible, again.focusId, -1);
  assert.deepEqual(up.selection.ids, ["b", "c", "d"]);
  assert.equal(up.focusId, "c");
});

test("shift extend at the ends keeps the focused row checked", () => {
  const top = extendSelection(EMPTY_THREAD_MULTI_SELECT, visible, "a", -1);
  assert.deepEqual(top.selection.ids, ["a"]);
  assert.equal(top.focusId, "a");
  const bottom = extendSelection(top.selection, visible, "e", 1);
  assert.equal(bottom.focusId, "e");
  assert.ok(bottom.selection.ids.includes("a"));
  assert.ok(bottom.selection.ids.includes("e"));
});

test("command A selects every visible row", () => {
  const all = selectAllVisible(visible, "c");
  assert.deepEqual(all.ids, visible);
  assert.equal(all.anchor, "c");
  assert.deepEqual(selectAllVisible([], "c"), EMPTY_THREAD_MULTI_SELECT);
});

test("leaving the list drops checked rows that are no longer visible", () => {
  const checked = selectAllVisible(visible, "a");
  const pruned = pruneSelection(checked, ["c", "e"]);
  assert.deepEqual(pruned.ids, ["c", "e"]);
  assert.equal(pruned.anchor, "e");
  assert.equal(pruneSelection(pruned, ["c", "e"]), pruned);
  assert.equal(pruneSelection(checked, []), EMPTY_THREAD_MULTI_SELECT);
});

test("after a bulk remove, focus lands on the next remaining row", () => {
  assert.equal(nextFocusAfterRemoval(visible, ["b", "c"]), "d");
  assert.equal(nextFocusAfterRemoval(visible, ["d", "e"]), "c");
  assert.equal(nextFocusAfterRemoval(visible, ["a"]), "b");
  assert.equal(nextFocusAfterRemoval(visible, visible), null);
  assert.equal(nextFocusAfterRemoval(visible, ["missing"]), "a");
});

test("command-click keeps the open thread and toggles the clicked row", () => {
  const both = commandClickSelection(EMPTY_THREAD_MULTI_SELECT, "c", "a");
  assert.deepEqual(both.ids, ["a", "c"]);
  assert.equal(both.anchor, "c");
  const dropped = commandClickSelection(both, "a", "a");
  assert.deepEqual(dropped.ids, ["c"]);
  const onlyOpen = commandClickSelection(EMPTY_THREAD_MULTI_SELECT, "a", "a");
  assert.deepEqual(onlyOpen.ids, ["a"]);
});

test("shift-click checks the visible range from the anchor", () => {
  const fromOpen = shiftClickSelection(EMPTY_THREAD_MULTI_SELECT, visible, "d", "b");
  assert.deepEqual(fromOpen.ids, ["b", "c", "d"]);
  assert.equal(fromOpen.anchor, "b");
  const upward = shiftClickSelection(fromOpen, visible, "a", "b");
  assert.deepEqual(upward.ids, ["a", "b"]);
  assert.equal(upward.anchor, "b");
  assert.deepEqual(plainClickSelection(), EMPTY_THREAD_MULTI_SELECT);
});

test("clearing the selection store drops every checked row", () => {
  setThreadMultiSelect(selectAllVisible(visible, "a"));
  assert.equal(getThreadMultiSelect().ids.length, visible.length);
  clearThreadMultiSelect();
  assert.equal(getThreadMultiSelect(), EMPTY_THREAD_MULTI_SELECT);
});
