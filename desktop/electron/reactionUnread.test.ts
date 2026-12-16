import assert from "node:assert/strict";
import test from "node:test";
import { withoutReactionUnread } from "./reactionUnread.js";
import type { Conversation, Message } from "./types.js";

function conversation(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id,
    accountID: "me@x.com",
    mailbox: "inbox",
    inboxTab: "primary",
    subject: id,
    participantEmails: ["a@x.com"],
    lastMessageAt: "2026-12-14T12:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    ...extra,
  };
}

function message(id: string, conversationID: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    conversationID,
    from: "ryan@x.com",
    sentAt: "2026-12-14T12:00:00.000Z",
    body: "hi",
    recipientEmails: ["me@x.com"],
    attachments: [],
    ...extra,
  };
}

test("an unread reaction keeps a forward subthread unread and moves its time", () => {
  const next = withoutReactionUnread(
    [conversation("child", { forwardParentID: "parent", unread: false })],
    {
      child: [
        message("letter", "child", { rfcMessageID: "<letter@x>" }),
        message("react", "child", {
          sentAt: "2026-12-15T18:00:00.000Z",
          unread: true,
          reaction: { emoji: "👍", to: "<letter@x>" },
        }),
      ],
    },
  );
  assert.equal(next[0]?.unread, true);
  assert.equal(next[0]?.lastMessageAt, "2026-12-15T18:00:00.000Z");
});

test("a newer reaction marks a forward subthread unread even without the unread flag", () => {
  const next = withoutReactionUnread(
    [conversation("child", { forwardParentID: "parent", unread: false })],
    {
      child: [
        message("letter", "child", { rfcMessageID: "<letter@x>" }),
        message("react", "child", {
          sentAt: "2026-12-16T19:57:30.000Z",
          unread: false,
          reaction: { emoji: "😃", to: "<letter@x>" },
        }),
      ],
    },
  );
  assert.equal(next[0]?.unread, true);
  assert.equal(next[0]?.lastMessageAt, "2026-12-16T19:57:30.000Z");
});

test("an unread reaction does not mark a normal thread unread", () => {
  const next = withoutReactionUnread([conversation("thread", { unread: true })], {
    thread: [
      message("letter", "thread", { rfcMessageID: "<letter@x>" }),
      message("react", "thread", {
        sentAt: "2026-12-15T18:00:00.000Z",
        unread: true,
        reaction: { emoji: "👍", to: "<letter@x>" },
      }),
    ],
  });
  assert.equal(next[0]?.unread, false);
  assert.equal(next[0]?.lastMessageAt, "2026-12-14T12:00:00.000Z");
});
