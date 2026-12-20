import assert from "node:assert/strict";
import test from "node:test";
import { ticktickRespondTitle, ticktickSenderName, ticktickThreadContents } from "./ticktickTitle.ts";
import type { Conversation, Message } from "./types.ts";

const conversation = {
  id: "c1",
  accountID: "a1",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: "This is a test message",
  participantEmails: ["ryan@example.com", "sean@example.com"],
  lastMessageAt: "2026-12-18T00:00:00Z",
  unread: false,
  localTitle: null,
  pinnedAt: null,
  lastFrom: "ryan@example.com",
} as Conversation;

function message(partial: Partial<Message> & Pick<Message, "id" | "from">): Message {
  return {
    conversationID: "c1",
    sentAt: "2026-12-18T00:00:00Z",
    body: "",
    recipientEmails: [],
    attachments: [],
    ...partial,
  };
}

test("the default task title asks to respond to the sender", () => {
  assert.equal(ticktickRespondTitle("Sean Hagerty"), "Respond to Sean Hagerty");
  assert.equal(ticktickRespondTitle("  "), "Respond to this thread");
});

test("the sender is the latest inbound message, not you", () => {
  const name = ticktickSenderName(
    conversation,
    [
      message({ id: "1", from: "sean@example.com", fromName: "Sean Hagerty" }),
      message({ id: "2", from: "ryan@example.com", fromSelf: true }),
    ],
    { "sean@example.com": { name: "Sean Hagerty", email: "sean@example.com", initials: "SH", color: "blue" } },
    { email: "ryan@example.com", displayName: "Ryan Hagerty", color: "green" },
  );
  assert.equal(name, "Sean Hagerty");
});

test("thread contents keep each message sender and text", () => {
  const text = ticktickThreadContents(
    [
      message({ id: "1", from: "sean@example.com", fromName: "Sean Hagerty", body: "Need the quote." }),
      message({ id: "2", from: "ryan@example.com", htmlBody: "<p>On it.</p>" }),
    ],
    {},
  );
  assert.match(text, /Sean Hagerty/);
  assert.match(text, /Need the quote/);
  assert.match(text, /On it/);
});
