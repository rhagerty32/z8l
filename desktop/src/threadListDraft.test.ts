import assert from "node:assert/strict";
import test from "node:test";
import { listRowNeedsDraftIcon } from "./threadListDraft.ts";

const empty = {
  scheduled: false,
  timeShowsDraft: false,
  hasDraftFlag: false,
  anyMessageDraft: false,
  replyText: false,
  draftFiles: 0,
};

test("a reply draft shows an icon when the time column does not", () => {
  assert.equal(listRowNeedsDraftIcon({ ...empty, replyText: true }), true);
});

test("a draft file on the composer shows an icon", () => {
  assert.equal(listRowNeedsDraftIcon({ ...empty, draftFiles: 1 }), true);
});

test("a stored draft flag shows an icon", () => {
  assert.equal(listRowNeedsDraftIcon({ ...empty, hasDraftFlag: true }), true);
});

test("a draft message that is not the latest row still shows an icon", () => {
  assert.equal(listRowNeedsDraftIcon({ ...empty, anyMessageDraft: true }), true);
});

test("the time column already shows the draft icon", () => {
  assert.equal(listRowNeedsDraftIcon({ ...empty, timeShowsDraft: true, replyText: true }), false);
});

test("a scheduled send keeps the clock and skips the draft icon", () => {
  assert.equal(listRowNeedsDraftIcon({ ...empty, scheduled: true, hasDraftFlag: true }), false);
});

test("a thread with no draft shows no icon", () => {
  assert.equal(listRowNeedsDraftIcon(empty), false);
});
