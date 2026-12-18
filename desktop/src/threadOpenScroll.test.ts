import assert from "node:assert/strict";
import test from "node:test";
import type { Message } from "./types.ts";
import {
  decideThreadOpenScrollTarget,
  firstUnreadMessageId,
  newestOpenScroll,
  scrollTopForFirstUnread,
  settleThreadStick,
  shouldFollowThreadGrowth,
  shouldPinThreadOnResize,
} from "./threadOpenScroll.ts";

function msg(id: string, over: Partial<Message> = {}): Message {
  return {
    id,
    conversationID: "c1",
    from: "them@example.com",
    body: "Body",
    sentAt: "2025-01-01T00:00:00.000Z",
    recipientEmails: ["me@example.com"],
    attachments: [],
    unread: false,
    isDraft: false,
    ...over,
  };
}

test("first unread skips read mail, drafts, and hidden reactions", () => {
  const reaction = msg("r1", {
    unread: true,
    reaction: { emoji: "👍", to: "msg-parent" },
    rfcMessageID: "rfc-r1",
  });
  const parent = msg("parent", { rfcMessageID: "msg-parent" });
  const thread = [parent, reaction, msg("m2", { unread: true })];
  assert.equal(firstUnreadMessageId(thread, thread), "m2");
  assert.equal(firstUnreadMessageId([msg("d1", { unread: true, isDraft: true })], []), null);
});

test("read thread opens at the bottom", () => {
  const target = decideThreadOpenScrollTarget(null, {
      scrollHeight: 2_000,
      clientHeight: 600,
      firstUnreadOffsetTop: 0,
      firstUnreadHeight: 400,
    });
  assert.equal(target, "bottom");
});

test("long unread opens at the top of the first unread message", () => {
  const metrics = {
    scrollHeight: 2_000,
    clientHeight: 600,
    firstUnreadOffsetTop: 400,
    firstUnreadHeight: 1_200,
  };
  assert.equal(decideThreadOpenScrollTarget("m1", metrics), "first-unread-top");
});

test("short trailing unread can stay pinned to the bottom", () => {
  const metrics = {
    scrollHeight: 1_000,
    clientHeight: 600,
    firstUnreadOffsetTop: 450,
    firstUnreadHeight: 120,
  };
  assert.equal(decideThreadOpenScrollTarget("m1", metrics), "bottom");
});

test("a short newest message opens at the bottom", () => {
  assert.equal(newestOpenScroll({ messageHeight: 180, clientHeight: 600, textLength: 80 }), "bottom");
});

test("a newest message taller than the pane opens at its start", () => {
  assert.equal(newestOpenScroll({ messageHeight: 900, clientHeight: 600, textLength: 80 }), "message-top");
});

test("a long body opens at its start before the frame has a real height", () => {
  assert.equal(newestOpenScroll({ messageHeight: 180, clientHeight: 600, textLength: 2000 }), "message-top");
});

test("scroll top for first unread aligns the message top", () => {
  assert.equal(scrollTopForFirstUnread(320), 320);
  assert.equal(scrollTopForFirstUnread(12, 8), 4);
});

test("an upward move leaves the bottom inside the slack", () => {
  const next = settleThreadStick({ distanceFromBottom: 24, movedUp: true, detached: false });
  assert.equal(next.stickToBottom, false);
  assert.equal(next.detached, true);
  assert.equal(next.blockResizePin, true);
});

test("a detached reader stays up until the floor", () => {
  const mid = settleThreadStick({ distanceFromBottom: 24, movedUp: false, detached: true });
  assert.equal(mid.stickToBottom, false);
  assert.equal(mid.detached, true);
  const floor = settleThreadStick({ distanceFromBottom: 0, movedUp: false, detached: true });
  assert.equal(floor.stickToBottom, true);
  assert.equal(floor.detached, false);
  assert.equal(floor.blockResizePin, false);
});

test("near the bottom without an upward move still sticks", () => {
  const next = settleThreadStick({ distanceFromBottom: 24, movedUp: false, detached: false });
  assert.equal(next.stickToBottom, true);
  assert.equal(next.detached, false);
  assert.equal(next.blockResizePin, false);
});

test("far from the bottom does not stick", () => {
  const next = settleThreadStick({ distanceFromBottom: 80, movedUp: false, detached: false });
  assert.equal(next.stickToBottom, false);
  assert.equal(next.detached, false);
  assert.equal(next.blockResizePin, true);
});

test("a placed thread stays still when images grow, and follows a new message", () => {
  assert.equal(shouldFollowThreadGrowth({ placed: false, placedCount: 0, messageCount: 4 }), true);
  assert.equal(shouldFollowThreadGrowth({ placed: true, placedCount: 4, messageCount: 4 }), false);
  assert.equal(shouldFollowThreadGrowth({ placed: true, placedCount: 4, messageCount: 5 }), true);
});

test("resize pin is blocked while anchored on first unread", () => {
  assert.equal(
    shouldPinThreadOnResize({ stickToBottom: true, blockResizePin: true, findOpen: false }),
    false,
  );
  assert.equal(
    shouldPinThreadOnResize({ stickToBottom: true, blockResizePin: false, findOpen: false }),
    true,
  );
  assert.equal(
    shouldPinThreadOnResize({ stickToBottom: false, blockResizePin: false, findOpen: false }),
    false,
  );
});