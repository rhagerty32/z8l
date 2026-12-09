import assert from "node:assert/strict";
import test from "node:test";
import { messageFace, withMessageFace } from "./conversationFace.js";
import type { Conversation, Message } from "./types.js";

function message(partial: Partial<Message> & Pick<Message, "id" | "body">): Message {
  return {
    conversationID: "c",
    from: "a@b.co",
    sentAt: "2026-01-01T00:00:00.000Z",
    recipientEmails: [],
    attachments: [],
    ...partial,
  };
}

const conversation: Conversation = {
  id: "c",
  accountID: "me@b.co",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: "Hi",
  participantEmails: ["a@b.co"],
  lastMessageAt: "2026-01-02T00:00:00.000Z",
  unread: false,
  localTitle: null,
  pinnedAt: null,
};

test("message face keeps a short preview and the queued send", () => {
  const face = messageFace([
    message({ id: "1", body: "older" }),
    message({
      id: "2",
      body: `  ${"word ".repeat(80)}`,
      from: "late@b.co",
      scheduledAt: "2026-02-01T00:00:00.000Z",
      attachments: [{ id: "a", filename: "a.pdf", mimeType: "application/pdf", byteCount: 1, kind: "file" }],
    }),
  ]);
  assert.equal(face.messageCount, 2);
  assert.equal(face.attachmentCount, 1);
  assert.equal(face.lastFrom, "late@b.co");
  assert.equal(face.hasScheduled, true);
  assert.equal(face.scheduledAt, "2026-02-01T00:00:00.000Z");
  assert.ok(face.preview.endsWith("…"));
  assert.ok(face.preview.length <= 180);
});

test("withMessageFace keeps the same object when nothing changed", () => {
  const once = withMessageFace(conversation, [message({ id: "1", body: "Hello" })]);
  const twice = withMessageFace(once, [message({ id: "1", body: "Hello" })]);
  assert.equal(twice, once);
  assert.equal(once.preview, "Hello");
  assert.equal(once.messageCount, 1);
});
