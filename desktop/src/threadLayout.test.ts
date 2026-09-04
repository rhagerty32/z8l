import assert from "node:assert/strict";
import test from "node:test";
import {
  ejectPane,
  overlayLabel,
  placePane,
  replaceFocused,
  retainLayout,
  zoneFromPoint,
  splitSlotFor,
  zoneKey,
  type ThreadLayout,
} from "./threadLayout.ts";

const row: ThreadLayout = { kind: "row", ids: ["a", "b"] };
const row3: ThreadLayout = { kind: "row3", ids: ["a", "b", "c"] };
const stackTop: ThreadLayout = { kind: "stack", ids: ["c", "a", "b"], stack: "top" };
const grid: ThreadLayout = { kind: "grid", ids: ["a", "b", "c", "d"] };
const workspace = { left: 0, top: 0, width: 1000, height: 800 };

test("placePane opens a two-pane row from a single thread", () => {
  assert.deepEqual(placePane(null, "a", "b", { type: "row", side: "left" }), {
    layout: { kind: "row", ids: ["b", "a"] },
    selectedID: "b",
  });
});

test("placePane inserts a third column instead of replacing", () => {
  assert.deepEqual(placePane(row, "a", "c", { type: "row3", slot: "start" }), {
    layout: { kind: "row3", ids: ["c", "a", "b"] },
    selectedID: "c",
  });
  assert.deepEqual(placePane(row, "a", "c", { type: "stack", edge: "top" }), {
    layout: { kind: "stack", ids: ["c", "a", "b"], stack: "top" },
    selectedID: "c",
  });
});

test("placePane folds three-across into a grid", () => {
  assert.deepEqual(placePane(row3, "a", "d", { type: "grid" }), {
    layout: { kind: "grid", ids: ["a", "b", "c", "d"] },
    selectedID: "d",
  });
});

test("placePane fills the open quadrant from a stack", () => {
  assert.deepEqual(placePane(stackTop, "c", "d", { type: "grid" }), {
    layout: { kind: "grid", ids: ["c", "d", "a", "b"] },
    selectedID: "d",
  });
});

test("placePane swaps and ejects existing panes", () => {
  assert.deepEqual(placePane(grid, "a", "c", { type: "swap", targetID: "b" }), {
    layout: { kind: "grid", ids: ["a", "c", "b", "d"] },
    selectedID: "c",
  });
  assert.deepEqual(placePane(row, "a", "a", { type: "eject" }), {
    layout: null,
    selectedID: "b",
  });
});

test("ejectPane collapses 4 → stack and 3 → row", () => {
  assert.deepEqual(ejectPane(grid, "b"), { kind: "stack", ids: ["a", "c", "d"], stack: "top" });
  assert.deepEqual(ejectPane(grid, "d"), { kind: "stack", ids: ["c", "a", "b"], stack: "bottom" });
  assert.deepEqual(ejectPane(row3, "b"), { kind: "row", ids: ["a", "c"] });
  assert.equal(ejectPane(row, "a"), null);
});

test("replaceFocused swaps only the focused slot", () => {
  assert.deepEqual(replaceFocused(row, "a", "z")?.ids, ["z", "b"]);
  assert.deepEqual(replaceFocused(row, "a", "b"), row);
});

test("retainLayout drops missing conversations", () => {
  assert.deepEqual(retainLayout(row3, (id) => id !== "b"), { kind: "row", ids: ["a", "c"] });
  assert.equal(retainLayout(row, (id) => id === "a"), null);
});

test("zoneFromPoint: single pane is left/right", () => {
  assert.equal(zoneKey(zoneFromPoint(200, 400, workspace, null, "x", null)), "row-left");
  assert.equal(zoneKey(zoneFromPoint(800, 400, workspace, null, "x", null)), "row-right");
});

test("zoneFromPoint: dragging an open two-pane thread uses the same left/right slide as the list", () => {
  const panes = [
    { id: "b", rect: { left: 0, top: 0, width: 500, height: 800 } },
    { id: "a", rect: { left: 508, top: 0, width: 492, height: 800 } },
  ];
  assert.equal(zoneKey(zoneFromPoint(200, 400, workspace, row, "a", null, { panes })), "row-left");
  assert.equal(zoneKey(zoneFromPoint(800, 400, workspace, row, "a", null)), "row-right");
  assert.equal(zoneFromPoint(300, 400, workspace, row, "a", null)?.type, "row");
  assert.notEqual(zoneFromPoint(500, 80, workspace, row, "a", null)?.type, "stack");
});

test("zoneFromPoint: two-pane insert stays live on a narrow workspace", () => {
  const narrow = { left: 0, top: 0, width: 640, height: 800 };
  assert.equal(zoneKey(zoneFromPoint(80, 400, narrow, row, "c", null)), "row3-start");
  assert.equal(zoneKey(zoneFromPoint(320, 400, narrow, row, "c", null)), "row3-mid");
  assert.equal(zoneKey(zoneFromPoint(600, 400, narrow, row, "c", null)), "row3-end");
});

test("zoneFromPoint: two-pane bands insert instead of replace", () => {
  assert.equal(zoneKey(zoneFromPoint(500, 80, workspace, row, "c", null)), "stack-top");
  assert.equal(zoneKey(zoneFromPoint(500, 760, workspace, row, "c", null)), "stack-bottom");
  assert.equal(zoneKey(zoneFromPoint(80, 400, workspace, row, "c", null)), "row3-start");
  assert.equal(zoneKey(zoneFromPoint(300, 400, workspace, row, "c", null)), "row3-start");
  assert.equal(zoneKey(zoneFromPoint(500, 400, workspace, row, "c", null)), "row3-mid");
  assert.equal(zoneKey(zoneFromPoint(700, 400, workspace, row, "c", null)), "row3-end");
  assert.equal(zoneKey(zoneFromPoint(920, 400, workspace, row, "c", null)), "row3-end");
});

test("zoneFromPoint: third drop on three-across is grid", () => {
  assert.equal(zoneKey(zoneFromPoint(400, 400, workspace, row3, "d", null)), "grid");
});

test("zoneFromPoint: moving an open stack pane uses the list slide", () => {
  assert.equal(zoneKey(zoneFromPoint(500, 80, workspace, stackTop, "c", null)), "stack-top");
  assert.equal(zoneKey(zoneFromPoint(80, 400, workspace, stackTop, "c", null)), "row3-start");
  assert.equal(zoneKey(zoneFromPoint(500, 400, workspace, stackTop, "a", null)), "row3-mid");
});

test("zoneFromPoint: moving an open three-across pane uses the list slide", () => {
  assert.equal(zoneKey(zoneFromPoint(80, 400, workspace, row3, "b", null)), "row3-start");
  assert.equal(zoneKey(zoneFromPoint(500, 400, workspace, row3, "b", null)), "row3-mid");
  assert.equal(zoneKey(zoneFromPoint(920, 400, workspace, row3, "b", null)), "row3-end");
});

test("zoneFromPoint: list hover ejects an open pane", () => {
  const list = { left: -280, top: 0, width: 260, height: 800 };
  assert.equal(zoneKey(zoneFromPoint(-100, 40, workspace, row, "a", null, { list })), "eject");
});

test("splitSlotFor names the open pane", () => {
  assert.equal(splitSlotFor(row, "a")?.label, "Left pane");
  assert.equal(splitSlotFor(row, "b")?.label, "Right pane");
  assert.equal(splitSlotFor(row3, "b")?.label, "Middle pane");
  assert.equal(splitSlotFor(null, "a"), null);
});

test("overlay labels stay specific", () => {
  assert.equal(overlayLabel({ type: "stack", edge: "top" }), "Full width on top");
  assert.equal(overlayLabel({ type: "row3", slot: "start" }), "Three across");
});
