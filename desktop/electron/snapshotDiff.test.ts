import assert from "node:assert/strict";
import test from "node:test";
import { isEmptyDiff, MailMirror } from "./snapshotDiff.js";
import type { Conversation, MailCache, Message, Person } from "./types.js";

const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  accountID: "me@x.com",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: id,
  participantEmails: ["a@x.com"],
  lastMessageAt: "2026-01-01T00:00:00Z",
  unread: false,
  localTitle: null,
  pinnedAt: null,
  ...extra,
});
const msg = (id: string, conversationID: string): Message => ({
  id,
  conversationID,
  from: "a@x.com",
  sentAt: "2026-01-01T00:00:00Z",
  body: "hi",
  recipientEmails: [],
  attachments: [],
});
const person = (email: string): Person => ({ name: email, email, initials: "A", color: "blue" });

function cacheOf(n: number): MailCache {
  const conversations = Array.from({ length: n }, (_, i) => conv(`c${i}`));
  return {
    account: null,
    people: { "a@x.com": person("a@x.com") },
    conversations,
    messages: Object.fromEntries(conversations.map((c) => [c.id, [msg(`m-${c.id}`, c.id)]])),
    gmailLabels: [],
    historyID: "1",
    pageCursors: {},
    lastSyncedAt: null,
  };
}

test("an untouched cache produces an empty diff", () => {
  const cache = cacheOf(100);
  const mirror = new MailMirror();
  mirror.reset(cache);
  assert.equal(isEmptyDiff(mirror.advance(cache)), true);
  assert.equal(isEmptyDiff(mirror.advance({ ...cache, historyID: "2", lastSyncedAt: 5 })), true);
});

test("one patched conversation is the only thing sent", () => {
  const cache = cacheOf(1000);
  const mirror = new MailMirror();
  mirror.reset(cache);
  const next: MailCache = {
    ...cache,
    conversations: cache.conversations.map((c) => (c.id === "c7" ? { ...c, mailbox: "archive", inboxTab: null } : c)),
  };
  const diff = mirror.advance(next);
  assert.deepEqual(diff.upsertedConversations.map((c) => c.id), ["c7"]);
  assert.deepEqual(Object.keys(diff.messages), ["c7"]);
  assert.equal(diff.removedConversationIDs.length, 0);
  assert.equal(diff.conversationCount, 1000);
  assert.equal(isEmptyDiff(mirror.advance(next)), true, "the mirror advanced");
});

test("new message lists, removals, people and labels are reported", () => {
  const cache = cacheOf(10);
  const mirror = new MailMirror();
  mirror.reset(cache);
  const labels = [{ id: "L1", name: "Work", type: "user" }];
  const next: MailCache = {
    ...cache,
    conversations: cache.conversations.filter((c) => c.id !== "c3"),
    messages: { ...cache.messages, c5: [...cache.messages.c5!, msg("m-new", "c5")] },
    people: { ...cache.people, "b@x.com": person("b@x.com") },
    gmailLabels: labels,
  };
  delete next.messages.c3;
  const diff = mirror.advance(next);
  assert.deepEqual(diff.removedConversationIDs, ["c3"]);
  assert.deepEqual(Object.keys(diff.messages), ["c5"]);
  assert.equal(diff.upsertedConversations.length, 0);
  assert.deepEqual(diff.people.map((p) => p.email), ["b@x.com"]);
  assert.deepEqual(diff.gmailLabels, labels);
  assert.equal(diff.conversationCount, 9);
});

test("a conversation that appears is sent with its messages", () => {
  const cache = cacheOf(3);
  const mirror = new MailMirror();
  mirror.reset(cache);
  const added = conv("fresh");
  const next: MailCache = {
    ...cache,
    conversations: [added, ...cache.conversations],
    messages: { ...cache.messages, fresh: [msg("m-fresh", "fresh")] },
  };
  const diff = mirror.advance(next);
  assert.deepEqual(diff.upsertedConversations.map((c) => c.id), ["fresh"]);
  assert.deepEqual(Object.keys(diff.messages), ["fresh"]);
});
