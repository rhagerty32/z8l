import assert from "node:assert/strict";
import test from "node:test";
import { dictationEnterShouldSend } from "./dictationAudio.ts";

const enter = {
  key: "Enter",
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  isComposing: false,
};

test("plain Enter sends while dictation is listening", () => {
  assert.equal(dictationEnterShouldSend(enter, true), true);
});

test("Enter does not send when dictation is idle", () => {
  assert.equal(dictationEnterShouldSend(enter, false), false);
});

test("Shift Enter keeps a newline while dictating", () => {
  assert.equal(dictationEnterShouldSend({ ...enter, shiftKey: true }, true), false);
});

test("modified Enter does not use the dictation send path", () => {
  assert.equal(dictationEnterShouldSend({ ...enter, metaKey: true }, true), false);
  assert.equal(dictationEnterShouldSend({ ...enter, ctrlKey: true }, true), false);
  assert.equal(dictationEnterShouldSend({ ...enter, altKey: true }, true), false);
});

test("Enter during IME composition does not send", () => {
  assert.equal(dictationEnterShouldSend({ ...enter, isComposing: true }, true), false);
});
