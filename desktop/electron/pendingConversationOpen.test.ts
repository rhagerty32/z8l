import assert from "node:assert/strict";
import test from "node:test";
import { conversationIDFromPending, PENDING_OPEN_MAX_AGE_MS, pendingOpenRecord } from "./pendingConversationOpen.js";

test("a fresh notification click names the conversation", () => {
  const now = 1_000_000;
  const raw = pendingOpenRecord("thread-1", now);
  assert.equal(conversationIDFromPending(raw, now + 1_000), "thread-1");
});

test("a stale click is ignored", () => {
  const now = 1_000_000;
  const raw = pendingOpenRecord("thread-1", now);
  assert.equal(conversationIDFromPending(raw, now + PENDING_OPEN_MAX_AGE_MS + 1), null);
  assert.equal(conversationIDFromPending(null, now), null);
  assert.equal(conversationIDFromPending({ conversationID: " ", at: now }, now), null);
});
