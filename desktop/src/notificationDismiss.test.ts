import assert from "node:assert/strict";
import test from "node:test";
import { applyRemoteUnreadCount, resetNotificationDismissForTests, threadNotificationKey } from "./notificationDismiss.ts";

test("the shared notification id is thread:<threadId>", () => {
  assert.equal(threadNotificationKey("18f123abc"), "thread:18f123abc");
  assert.equal(threadNotificationKey("thread:18f123abc"), "thread:18f123abc");
  assert.equal(threadNotificationKey("  "), null);
});

test("an incoming unreadCount wins over the local fallback badge", () => {
  resetNotificationDismissForTests();
  assert.equal(applyRemoteUnreadCount(4, 9), 4);
  assert.equal(applyRemoteUnreadCount(undefined, 9), 9);
  assert.equal(applyRemoteUnreadCount(-2, 9), 0);
});
