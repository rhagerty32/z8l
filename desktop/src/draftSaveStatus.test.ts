import assert from "node:assert/strict";
import test from "node:test";
import {
  draftSavePhase,
  noteDraftSaveFailed,
  noteDraftSaveIdle,
  noteDraftSaved,
  noteDraftSaving,
  resetDraftSaveStatusForTests,
} from "./draftSaveStatus.ts";

test("draft save status moves from saving to saved", () => {
  resetDraftSaveStatusForTests();
  assert.equal(draftSavePhase("t1"), "idle");
  noteDraftSaving("t1");
  assert.equal(draftSavePhase("t1"), "saving");
  noteDraftSaved("t1");
  assert.equal(draftSavePhase("t1"), "saved");
  noteDraftSaveIdle("t1");
  assert.equal(draftSavePhase("t1"), "idle");
});

test("a later save replaces a failed draft caption", () => {
  resetDraftSaveStatusForTests();
  noteDraftSaveFailed("t1");
  assert.equal(draftSavePhase("t1"), "failed");
  noteDraftSaving("t1");
  assert.equal(draftSavePhase("t1"), "saving");
  resetDraftSaveStatusForTests();
});
