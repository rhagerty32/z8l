import assert from "node:assert/strict";
import test from "node:test";
import { buildContactHistory } from "./contactHistory.js";
import type { Conversation, Message } from "./types.js";

const ME = "ryan@spotparking.com";
const THEM = "michael.baggott@buffalosabres.com";

function conversation(patch: Partial<Conversation> & { id: string }): Conversation {
  return {
    accountID: ME,
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Subject",
    participantEmails: [ME, THEM],
    lastMessageAt: "2026-12-20T12:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    ...patch,
  };
}

function message(patch: Partial<Message> & { id: string; conversationID: string }): Message {
  return {
    from: THEM,
    sentAt: "2026-12-20T12:00:00.000Z",
    body: "hello",
    recipientEmails: [ME],
    attachments: [],
    ...patch,
  };
}

test("history folds threads, files, and stats for one contact", () => {
  const history = buildContactHistory({
    email: THEM,
    selfEmails: [ME],
    conversations: [
      conversation({ id: "c1", subject: "Scope and pricing", messageCount: 4, unread: true }),
      conversation({ id: "c2", subject: "Gates", participantEmails: [ME, "dean@spotparking.com"] }),
      conversation({ id: "c3", subject: "Spam", mailbox: "spam" }),
    ],
    messagesByConversation: {
      c1: [
        message({ id: "m1", conversationID: "c1", from: ME, recipientEmails: [THEM], sentAt: "2026-03-01T10:00:00.000Z", body: "first" }),
        message({
          id: "m2",
          conversationID: "c1",
          sentAt: "2026-03-01T14:00:00.000Z",
          body: "Attached the latest scope doc.",
          attachments: [{ id: "a1", filename: "Scope.pdf", byteCount: 100, kind: "file" }],
        }),
        message({
          id: "m3",
          conversationID: "c1",
          sentAt: "2026-12-20T12:00:00.000Z",
          body: "Same file again.",
          attachments: [{ id: "a2", filename: "Scope.pdf", byteCount: 100, kind: "file" }],
        }),
      ],
      c2: [message({ id: "m4", conversationID: "c2", from: "dean@spotparking.com", recipientEmails: [ME] })],
      c3: [message({ id: "m5", conversationID: "c3" })],
    },
  });

  assert.equal(history.threads.length, 1);
  assert.equal(history.threads[0].subject, "Scope and pricing");
  assert.equal(history.threads[0].preview, "Same file again.");
  assert.equal(history.threads[0].messageCount, 4);
  assert.equal(history.threads[0].unread, true);
  assert.equal(history.files.length, 1);
  assert.equal(history.files[0].copies, 2);
  assert.equal(history.files[0].attachment.id, "a2");
  assert.equal(history.files[0].message.body, "");
  assert.deepEqual(history.stats, {
    threadCount: 1,
    fileCount: 1,
    firstContactAt: "2026-03-01T10:00:00.000Z",
    lastAt: "2026-12-20T12:00:00.000Z",
    typicalReplyHours: null,
  });
});

test("typical reply is the median gap after the user's message, needing 3 pairs", () => {
  const pairs: Message[] = [];
  const starts = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"];
  const gaps = [2, 4, 6, 100];
  starts.forEach((day, index) => {
    pairs.push(
      message({ id: `s${index}`, conversationID: "c1", from: ME, recipientEmails: [THEM], sentAt: `${day}T10:00:00.000Z` }),
      message({
        id: `r${index}`,
        conversationID: "c1",
        sentAt: new Date(Date.parse(`${day}T10:00:00.000Z`) + gaps[index] * 3_600_000).toISOString(),
      }),
    );
  });
  const history = buildContactHistory({
    email: THEM,
    selfEmails: [ME],
    conversations: [conversation({ id: "c1" })],
    messagesByConversation: { c1: pairs },
  });
  assert.equal(history.stats.typicalReplyHours, 5);
});

test("drafts and reactions do not count as contact mail", () => {
  const history = buildContactHistory({
    email: THEM,
    selfEmails: [ME],
    conversations: [conversation({ id: "c1", participantEmails: [ME] })],
    messagesByConversation: {
      c1: [
        message({ id: "m1", conversationID: "c1", isDraft: true }),
        message({ id: "m2", conversationID: "c1", reaction: { emoji: "👍" } }),
      ],
    },
  });
  assert.equal(history.threads.length, 0);
  assert.equal(history.stats.firstContactAt, null);
});
