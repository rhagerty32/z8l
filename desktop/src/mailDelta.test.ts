import assert from "node:assert/strict";
import test from "node:test";
import { mergeMailDelta, type RawMailbox } from "./mailDelta.ts";
import type { MailDelta } from "./desktopApi.ts";
import type { Conversation, Message, Person } from "./types.ts";

const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  accountID: "me@x.com",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: id,
  participantEmails: [],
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
  body: id,
  recipientEmails: [],
  attachments: [],
});
const person = (email: string): Person => ({ name: email, email, initials: "A", color: "blue" });

function mailbox(n: number): RawMailbox {
  const conversations = Array.from({ length: n }, (_, i) => conv(`c${i}`));
  return {
    conversations,
    messages: Object.fromEntries(conversations.map((c) => [c.id, [msg(`m-${c.id}`, c.id)]])),
    people: { "a@x.com": person("a@x.com") },
    gmailLabels: undefined,
  };
}

function delta(partial: Partial<MailDelta> & { conversationCount: number }): MailDelta {
  return {
    dataMode: "real",
    oauthConfigured: true,
    scheduleConfigured: false,
    electron: true,
    google: null,
    signingIn: false,
    authError: null,
    syncFraction: 0,
    syncLabel: "",
    account: null,
    seq: 2,
    baseSeq: 1,
    upsertedConversations: [],
    messages: {},
    removedConversationIDs: [],
    people: [],
    ...partial,
  };
}

test("a delta replaces a thread in place and leaves the rest as the same objects", () => {
  const prev = mailbox(1000);
  const archived = conv("c10", { mailbox: "archive", inboxTab: null });
  const next = mergeMailDelta(prev, delta({ conversationCount: 1000, upsertedConversations: [archived], messages: { c10: [msg("m-c10", "c10")] } }))!;
  assert.equal(next.conversations.length, 1000);
  assert.equal(next.conversations[10], archived);
  assert.equal(next.conversations[11], prev.conversations[11]);
  assert.equal(next.messages.c11, prev.messages.c11, "untouched message lists are shared");
  assert.notEqual(next.messages.c10, prev.messages.c10);
  assert.equal(next.people, prev.people);
});

test("new threads are appended and removed threads drop out with their messages", () => {
  const prev = mailbox(5);
  const fresh = conv("fresh");
  const next = mergeMailDelta(
    prev,
    delta({
      conversationCount: 5,
      upsertedConversations: [fresh],
      messages: { fresh: [msg("m-fresh", "fresh")] },
      removedConversationIDs: ["c1"],
    }),
  )!;
  assert.deepEqual(next.conversations.map((c) => c.id), ["c0", "c2", "c3", "c4", "fresh"]);
  assert.equal("c1" in next.messages, false);
  assert.equal(next.messages.fresh!.length, 1);
});

test("people and labels merge, and an empty delta changes nothing", () => {
  const prev = mailbox(3);
  const labels = [{ id: "L", name: "Work", type: "user" }];
  const next = mergeMailDelta(prev, delta({ conversationCount: 3, people: [person("b@x.com")], gmailLabels: labels }))!;
  assert.deepEqual(Object.keys(next.people).sort(), ["a@x.com", "b@x.com"]);
  assert.equal(next.gmailLabels, labels);
  const same = mergeMailDelta(prev, delta({ conversationCount: 3 }))!;
  assert.deepEqual(same.conversations, prev.conversations);
  assert.equal(same.people, prev.people);
});

test("a count that disagrees means a push was missed, so the merge refuses", () => {
  const prev = mailbox(10);
  assert.equal(mergeMailDelta(prev, delta({ conversationCount: 11 })), null);
});
