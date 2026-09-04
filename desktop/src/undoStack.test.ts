import assert from "node:assert/strict";
import test from "node:test";
import { createUndoStack } from "./undoStack.ts";

test("undo and redo reverse the last action", () => {
  const stack = createUndoStack();
  const log: string[] = [];
  stack.push({
    label: "Archive",
    undo: () => log.push("unarchive"),
    redo: () => log.push("archive"),
  });
  assert.equal(stack.peekUndo()?.label, "Archive");
  stack.undo();
  assert.deepEqual(log, ["unarchive"]);
  assert.equal(stack.peekRedo()?.label, "Archive");
  stack.redo();
  assert.deepEqual(log, ["unarchive", "archive"]);
  assert.equal(stack.peekUndo()?.label, "Archive");
});

test("a new push clears the redo side", () => {
  const stack = createUndoStack();
  const log: string[] = [];
  stack.push({
    label: "A",
    undo: () => log.push("undo-a"),
    redo: () => log.push("redo-a"),
  });
  stack.undo();
  stack.push({
    label: "B",
    undo: () => log.push("undo-b"),
    redo: () => log.push("redo-b"),
  });
  assert.equal(stack.peekRedo(), null);
  stack.redo();
  assert.deepEqual(log, ["undo-a"]);
});

test("caps the stack and drop removes by key", () => {
  const stack = createUndoStack(2);
  stack.push({ key: "1", label: "one", undo() {}, redo() {} });
  stack.push({ key: "2", label: "two", undo() {}, redo() {} });
  stack.push({ key: "3", label: "three", undo() {}, redo() {} });
  assert.equal(stack.peekUndo()?.label, "three");
  stack.undo();
  assert.equal(stack.peekUndo()?.label, "two");
  stack.drop("2");
  assert.equal(stack.peekUndo(), null);
  assert.equal(stack.peekRedo()?.label, "three");
  stack.drop("3");
  assert.equal(stack.peekRedo(), null);
});

test("undo and redo are no-ops on an empty stack", () => {
  const stack = createUndoStack();
  assert.equal(stack.undo(), null);
  assert.equal(stack.redo(), null);
});
