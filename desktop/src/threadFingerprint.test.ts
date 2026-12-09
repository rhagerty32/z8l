import assert from "node:assert/strict";
import test from "node:test";
import { isSharedTypingId, sharedTypingIds } from "./threadFingerprint.ts";

test("typing rooms are shared Message-IDs, not a Gmail thread id", () => {
  assert.equal(isSharedTypingId("g:18abc"), false);
  assert.equal(isSharedTypingId("ab"), false);
  assert.equal(isSharedTypingId("has space@x"), false);
  assert.deepEqual(sharedTypingIds(["g:18abc", "<old@mail.example>", "new@mail.example"]), ["old@mail.example", "new@mail.example"]);
  assert.deepEqual(sharedTypingIds(["g:only"]), []);
  assert.deepEqual(sharedTypingIds(["a@x", "b@x", "c@x", "d@x"]), ["a@x", "b@x", "c@x"]);
});
