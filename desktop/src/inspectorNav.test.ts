import assert from "node:assert/strict";
import test from "node:test";
import { inspectorKeyAction } from "./inspectorNav.ts";

test("J and K move between inspector rows and wrap", () => {
  assert.deepEqual(inspectorKeyAction(4, 0, { key: "j" }).command, { type: "move", index: 1 });
  assert.deepEqual(inspectorKeyAction(4, 1, { key: "k" }).command, { type: "move", index: 0 });
  assert.deepEqual(inspectorKeyAction(4, 3, { key: "J" }).command, { type: "move", index: 0 });
  assert.deepEqual(inspectorKeyAction(4, 0, { key: "K" }).command, { type: "move", index: 3 });
  assert.deepEqual(inspectorKeyAction(4, -1, { key: "ArrowDown" }).command, { type: "move", index: 0 });
  assert.deepEqual(inspectorKeyAction(4, -1, { key: "ArrowUp" }).command, { type: "move", index: 3 });
});

test("Home, End, Enter, Space, and Escape act on the focused row", () => {
  assert.deepEqual(inspectorKeyAction(4, 2, { key: "Home" }).command, { type: "move", index: 0 });
  assert.deepEqual(inspectorKeyAction(4, 2, { key: "End" }).command, { type: "move", index: 3 });
  assert.deepEqual(inspectorKeyAction(4, 2, { key: "Enter" }).command, { type: "open", index: 2 });
  assert.deepEqual(inspectorKeyAction(4, 1, { key: " " }).command, { type: "open", index: 1 });
  assert.deepEqual(inspectorKeyAction(4, -1, { key: "Enter" }).command, { type: "open", index: 0 });
  assert.deepEqual(inspectorKeyAction(4, 1, { key: "Escape" }).command, { type: "back" });
});

test("an empty inspector still swallows movement and leaves on Escape", () => {
  assert.equal(inspectorKeyAction(0, -1, { key: "j" }).handled, true);
  assert.deepEqual(inspectorKeyAction(0, -1, { key: "j" }).command, { type: "noop" });
  assert.deepEqual(inspectorKeyAction(0, -1, { key: "Escape" }).command, { type: "back" });
  assert.equal(inspectorKeyAction(0, -1, { key: "Tab" }).handled, false);
});

test("modifier chords and shifted movement are not inspector row steps", () => {
  assert.equal(inspectorKeyAction(4, 0, { key: "\\", meta: true, shift: true }).handled, false);
  assert.equal(inspectorKeyAction(4, 0, { key: "j", shift: true }).handled, true);
  assert.deepEqual(inspectorKeyAction(4, 0, { key: "j", shift: true }).command, { type: "noop" });
  assert.equal(inspectorKeyAction(4, 0, { key: "e" }).handled, false);
});
