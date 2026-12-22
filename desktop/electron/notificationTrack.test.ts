import assert from "node:assert/strict";
import test from "node:test";
import {
  applyIncomingNotificationDismiss,
  DismissDeduper,
  handleMailNotificationClick,
  parseNotificationDismiss,
  ThreadNotificationTracker,
  threadNotificationKey,
} from "./notificationTrack.js";

class FakeNotification {
  closed = 0;
  close(): void {
    this.closed += 1;
  }
}

test("mail banners are tracked by thread:<threadId> and a newer banner closes the old one", () => {
  assert.equal(threadNotificationKey("18f123abc"), "thread:18f123abc");
  assert.equal(threadNotificationKey("thread:18f123abc"), "thread:18f123abc");
  assert.equal(threadNotificationKey("thread:ryan@spotparking.com:18f123abc"), "thread:18f123abc");
  const tracker = new ThreadNotificationTracker<FakeNotification>();
  const first = new FakeNotification();
  const second = new FakeNotification();
  tracker.track("18f123abc", first);
  tracker.track("18f123abc", second);
  assert.equal(first.closed, 1);
  assert.equal(tracker.has("18f123abc"), true);
  tracker.forget("18f123abc", second);
  assert.equal(tracker.has("18f123abc"), false);
});

test("clicking a Mac banner marks the thread read and broadcasts dismiss", async () => {
  const calls: string[] = [];
  await handleMailNotificationClick({
    threadId: "18f123abc",
    unread: true,
    unreadCount: 2,
    focusAndOpen: () => calls.push("open"),
    markRead: () => {
      calls.push("read");
    },
    closeLocal: (threadId) => calls.push(`close:${threadId}`),
    dismissRemote: (payload) => {
      calls.push(`dismiss:${payload.threadId}:${payload.unreadCount}`);
    },
  });
  assert.deepEqual(calls, ["open", "close:18f123abc", "read", "dismiss:18f123abc:2"]);
});

test("an incoming notification-dismiss closes the tracked banner and keeps the badge count", () => {
  const tracker = new ThreadNotificationTracker<FakeNotification>();
  const banner = new FakeNotification();
  tracker.track("18f123abc", banner);
  const result = applyIncomingNotificationDismiss(tracker, {
    type: "notification-dismiss",
    threadId: "18f123abc",
    unreadCount: 4,
  });
  assert.deepEqual(result, { threadId: "18f123abc", closed: true, unreadCount: 4 });
  assert.equal(banner.closed, 1);
  assert.equal(tracker.has("18f123abc"), false);
  assert.equal(parseNotificationDismiss({ type: "changed", threadId: "18f123abc" }), null);
});

test("a delta sync closes banners for threads that are no longer unread in Inbox", () => {
  const tracker = new ThreadNotificationTracker<FakeNotification>();
  const read = new FakeNotification();
  const unread = new FakeNotification();
  tracker.track("read-thread", read);
  tracker.track("unread-thread", unread);
  const closed = tracker.closeRead(new Set(["unread-thread"]));
  assert.deepEqual(closed, ["read-thread"]);
  assert.equal(read.closed, 1);
  assert.equal(unread.closed, 0);
  assert.equal(tracker.has("unread-thread"), true);
});

test("dismiss broadcasts are deduped per thread", () => {
  let now = 1_000;
  const deduper = new DismissDeduper(2_000, () => now);
  assert.equal(deduper.shouldSend("18f123abc"), true);
  assert.equal(deduper.shouldSend("thread:18f123abc"), false);
  now = 3_100;
  assert.equal(deduper.shouldSend("18f123abc"), true);
});
