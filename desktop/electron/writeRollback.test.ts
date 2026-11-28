import assert from "node:assert/strict";
import test from "node:test";
import { restoreConversationFields, restoreRemovedConversation } from "./writeRollback.js";
import type { Conversation, MailCache, Message } from "./types.js";

const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  accountID: "me@x.com",
  mailbox: "inbox",
  inboxTab: "updates",
  subject: id,
  participantEmails: [],
  lastMessageAt: "2026-01-01T00:00:00Z",
  unread: true,
  localTitle: null,
  pinnedAt: null,
  ...extra,
});
const msg = (id: string, unread: boolean): Message => ({
  id,
  conversationID: "a",
  from: "x@x.com",
  sentAt: "2026-01-01T00:00:00Z",
  body: "",
  recipientEmails: [],
  attachments: [],
  unread,
});
const base = (): MailCache => ({
  account: null,
  people: {},
  conversations: [conv("a"), conv("b")],
  messages: { a: [msg("a1", true), msg("a2", true)], b: [msg("b1", false)] },
  gmailLabels: [],
  historyID: "1",
  pageCursors: {},
  lastSyncedAt: null,
});

test("a failed archive puts the mailbox and tab back", () => {
  const before = base();
  const restore = restoreConversationFields(before, "a", ["mailbox", "inboxTab"]);
  const optimistic: MailCache = {
    ...before,
    conversations: before.conversations.map((c) => (c.id === "a" ? { ...c, mailbox: "archive", inboxTab: null } : c)),
  };
  const rolledBack = restore(optimistic);
  const a = rolledBack.conversations.find((c) => c.id === "a")!;
  assert.equal(a.mailbox, "inbox");
  assert.equal(a.inboxTab, "updates");
  assert.equal(rolledBack.conversations.find((c) => c.id === "b"), before.conversations[1]);
});

test("rollback keeps changes a poll made to other fields in the meantime", () => {
  const before = base();
  const restore = restoreConversationFields(before, "a", ["mailbox", "inboxTab"]);
  const polled: MailCache = {
    ...before,
    conversations: before.conversations.map((c) =>
      c.id === "a" ? { ...c, mailbox: "archive", inboxTab: null, subject: "renamed by poll", lastMessageAt: "2026-02-02T00:00:00Z" } : c,
    ),
  };
  const a = restore(polled).conversations.find((c) => c.id === "a")!;
  assert.equal(a.subject, "renamed by poll");
  assert.equal(a.mailbox, "inbox");
});

test("a failed mark-read restores unread flags on the conversation and its messages", () => {
  const before = base();
  const restore = restoreConversationFields(before, "a", ["unread"], true);
  const optimistic: MailCache = {
    ...before,
    conversations: before.conversations.map((c) => (c.id === "a" ? { ...c, unread: false } : c)),
    messages: { ...before.messages, a: before.messages.a!.map((m) => ({ ...m, unread: false })) },
  };
  const rolledBack = restore(optimistic);
  assert.equal(rolledBack.conversations[0]!.unread, true);
  assert.deepEqual(rolledBack.messages.a!.map((m) => m.unread), [true, true]);
});

test("message flags are left alone when a poll changed the message set", () => {
  const before = base();
  const restore = restoreConversationFields(before, "a", ["unread"], true);
  const polled: MailCache = {
    ...before,
    messages: { ...before.messages, a: [...before.messages.a!.map((m) => ({ ...m, unread: false })), msg("a3", true)] },
  };
  assert.equal(restore(polled).messages.a!.length, 3);
});

test("a failed permanent delete brings the conversation back where it was", () => {
  const before = base();
  const restore = restoreRemovedConversation(before, "a");
  const removed: MailCache = {
    ...before,
    conversations: before.conversations.filter((c) => c.id !== "a"),
    messages: { b: before.messages.b! },
  };
  const rolledBack = restore(removed);
  assert.deepEqual(rolledBack.conversations.map((c) => c.id), ["a", "b"]);
  assert.equal(rolledBack.messages.a!.length, 2);
  assert.equal(restore(rolledBack), rolledBack, "restoring twice changes nothing");
});
