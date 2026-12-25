import assert from "node:assert/strict";
import test from "node:test";
import { draftSyncWork, type DraftSyncSlices } from "./draftSyncGate.ts";

function slices(patch: Partial<DraftSyncSlices> = {}): DraftSyncSlices {
  return {
    composing: true,
    compose: { body: "h" },
    conversations: ["a"],
    messages: { a: [] },
    draftAttachmentsByThread: {},
    selectedID: "a",
    google: { email: "me@example.com" },
    uiPreview: false,
    ...patch,
  };
}

test("a compose keystroke runs no conversation scan", () => {
  const prev = slices();
  const work = draftSyncWork(prev, slices({ compose: { body: "hi" }, conversations: prev.conversations, messages: prev.messages, draftAttachmentsByThread: prev.draftAttachmentsByThread, google: prev.google }));
  assert.deepEqual(work, { compose: true, unsavedReplies: false, adopt: false, selectionChanged: false });
});

test("an unrelated store emit runs nothing", () => {
  const prev = slices();
  const work = draftSyncWork(prev, { ...prev });
  assert.deepEqual(work, { compose: false, unsavedReplies: false, adopt: false, selectionChanged: false });
});

test("mailbox changes run the reply scans; message changes run adoption", () => {
  const prev = slices();
  const byConversations = draftSyncWork(prev, slices({ conversations: ["a", "b"], compose: prev.compose, messages: prev.messages, draftAttachmentsByThread: prev.draftAttachmentsByThread, google: prev.google }));
  assert.equal(byConversations.unsavedReplies, true);
  assert.equal(byConversations.adopt, true);
  assert.equal(byConversations.compose, false);

  const byMessages = draftSyncWork(prev, slices({ messages: { a: ["draft"] }, compose: prev.compose, conversations: prev.conversations, draftAttachmentsByThread: prev.draftAttachmentsByThread, google: prev.google }));
  assert.equal(byMessages.adopt, true);
  assert.equal(byMessages.unsavedReplies, false);
});

test("sign-in and selection changes are seen", () => {
  const prev = slices({ google: null, composing: false });
  const work = draftSyncWork(prev, slices({ google: { email: "me@example.com" }, composing: false, compose: prev.compose, conversations: prev.conversations, messages: prev.messages, draftAttachmentsByThread: prev.draftAttachmentsByThread, selectedID: "b" }));
  assert.deepEqual(work, { compose: true, unsavedReplies: true, adopt: true, selectionChanged: true });
});
