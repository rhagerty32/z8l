import assert from "node:assert/strict";
import test from "node:test";
import { threadOpenedByFileDrop } from "./threadFileDrop.ts";

test("a file drop opens a different thread", () => {
  assert.equal(
    threadOpenedByFileDrop({ stay: false, selectedID: "a", composing: false, threadID: "b" }),
    true,
  );
});

test("a file drop opens the thread when a new message is on screen", () => {
  assert.equal(
    threadOpenedByFileDrop({ stay: false, selectedID: "a", composing: true, threadID: "a" }),
    true,
  );
});

test("a file drop stays on the thread that is already open", () => {
  assert.equal(
    threadOpenedByFileDrop({ stay: false, selectedID: "a", composing: false, threadID: "a" }),
    false,
  );
});

test("a file drop can stay put when the caller asks", () => {
  assert.equal(
    threadOpenedByFileDrop({ stay: true, selectedID: "a", composing: false, threadID: "b" }),
    false,
  );
});
