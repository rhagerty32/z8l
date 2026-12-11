import assert from "node:assert/strict";
import test from "node:test";
import { firstUnreadMessageId, threadOpenScroll } from "./threadOpenScroll.ts";

test("the first unread non-draft is the open target", () => {
  assert.equal(
    firstUnreadMessageId([
      { id: "a", unread: false },
      { id: "b", unread: true, isDraft: true },
      { id: "c", unread: true },
      { id: "d", unread: true },
    ]),
    "c",
  );
});

test("an unread thread with unread messages scrolls to the first unread, not the end", () => {
  const target = threadOpenScroll({
    conversationUnread: true,
    selfEmails: ["me@z8l.app"],
    messages: [
      { id: "old", from: "maya@northline.co", unread: false },
      { id: "fresh", from: "maya@northline.co", unread: true },
      { id: "later", from: "jordan@northline.co", unread: true },
    ],
  });
  assert.deepEqual(target, { kind: "unread", messageID: "fresh" });
});

test("a fully read thread opens at the end", () => {
  assert.deepEqual(
    threadOpenScroll({
      conversationUnread: false,
      messages: [{ id: "a", from: "maya@northline.co", unread: false }],
    }),
    { kind: "end" },
  );
});

test("unread mail that has not arrived yet waits, then falls back to the first other person", () => {
  assert.deepEqual(
    threadOpenScroll({ conversationUnread: true, messages: [] }),
    { kind: "pending" },
  );
  assert.deepEqual(
    threadOpenScroll({ conversationUnread: false, messages: [] }),
    { kind: "pending" },
  );
  assert.deepEqual(
    threadOpenScroll({
      conversationUnread: true,
      selfEmails: ["me@z8l.app"],
      messages: [
        { id: "mine", from: "me@z8l.app" },
        { id: "theirs", from: "maya@northline.co" },
      ],
    }),
    { kind: "unread", messageID: "theirs" },
  );
});
