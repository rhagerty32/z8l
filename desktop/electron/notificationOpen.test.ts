import assert from "node:assert/strict";
import test from "node:test";
import { stableUuid } from "./gmailMap.js";
import { conversationIDFromNotification } from "./notificationOpen.js";

test("a banner click opens the conversation, resolving a Gmail thread id with the account", () => {
  assert.equal(conversationIDFromNotification("  conv-1  ", "a@b.co"), "conv-1");
  assert.equal(conversationIDFromNotification("thread:t1", "a@b.co"), stableUuid("thread", "a@b.co", "t1"));
  assert.equal(conversationIDFromNotification("thread:t1", "  "), null);
  assert.equal(conversationIDFromNotification("thread:", "a@b.co"), null);
  assert.equal(conversationIDFromNotification("  ", "a@b.co"), null);
});
