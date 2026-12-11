import assert from "node:assert/strict";
import test from "node:test";
import { deleteGmailDrafts, isLocalComposeDraftID, pickDraftMessages, removeDraftMessages, type DraftDeleteClient } from "./draftDelete.js";
import { GmailAPIError } from "./gmailApi.js";
import type { Conversation, MailCache, Message } from "./types.js";

const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  accountID: "me@x.com",
  mailbox: "drafts",
  inboxTab: null,
  subject: id,
  participantEmails: [],
  lastMessageAt: "2026-01-03T00:00:00Z",
  unread: false,
  localTitle: null,
  pinnedAt: null,
  gmailThreadID: `t-${id}`,
  ...extra,
});
const msg = (id: string, conversationID: string, sentAt: string, extra: Partial<Message> = {}): Message => ({
  id,
  conversationID,
  from: "me@x.com",
  sentAt,
  body: id,
  recipientEmails: [],
  attachments: [],
  gmailMessageID: `g-${id}`,
  ...extra,
});
const cache = (conversations: Conversation[], messages: Record<string, Message[]>): MailCache => ({
  account: null,
  people: {},
  conversations,
  messages,
  gmailLabels: [],
  historyID: "1",
  pageCursors: {},
  lastSyncedAt: null,
});

/** A Drafts thread that is only a draft, and a Drafts thread with two real (archived) messages plus a reply draft. */
const fixture = () =>
  cache([conv("only"), conv("mixed"), conv("other", { mailbox: "inbox", inboxTab: "primary" })], {
    only: [msg("d1", "only", "2026-01-03T00:00:00Z", { isDraft: true })],
    mixed: [
      msg("r1", "mixed", "2026-01-01T00:00:00Z"),
      msg("r2", "mixed", "2026-01-02T00:00:00Z"),
      msg("d2", "mixed", "2026-01-03T00:00:00Z", { isDraft: true }),
    ],
    other: [msg("o1", "other", "2026-01-01T00:00:00Z")],
  });

test("local compose draft ids are recognized so main never acts on them", () => {
  assert.equal(isLocalComposeDraftID("local-draft:1234"), true);
  assert.equal(isLocalComposeDraftID("t-only"), false);
});

test("pickDraftMessages only takes drafts that have a Gmail message id", () => {
  const list = [
    msg("real", "c", "2026-01-01T00:00:00Z"),
    msg("draft", "c", "2026-01-02T00:00:00Z", { isDraft: true }),
    msg("local", "c", "2026-01-03T00:00:00Z", { isDraft: true, gmailMessageID: undefined }),
  ];
  assert.deepEqual(pickDraftMessages(list).map((m) => m.id), ["draft"]);
  assert.deepEqual(pickDraftMessages(list, ["real"]).map((m) => m.id), []);
});

test("deleting a draft-only Drafts thread removes the conversation", () => {
  const before = fixture();
  const removal = removeDraftMessages(before, "only");
  assert.equal(removal.removedConversation, true);
  assert.deepEqual(removal.removed.map((m) => m.id), ["d1"]);
  assert.equal(removal.cache.conversations.some((c) => c.id === "only"), false);
  assert.equal(removal.cache.messages.only, undefined);
  assert.equal(removal.cache.messages.other, before.messages.other);
});

test("deleting from a mixed Drafts thread keeps the real messages and files it under Archive, not Trash", () => {
  const removal = removeDraftMessages(fixture(), "mixed");
  assert.equal(removal.removedConversation, false);
  assert.deepEqual(removal.removed.map((m) => m.id), ["d2"]);
  assert.deepEqual(removal.cache.messages.mixed!.map((m) => m.id), ["r1", "r2"]);
  const mixed = removal.cache.conversations.find((c) => c.id === "mixed")!;
  assert.equal(mixed.mailbox, "archive");
  assert.equal(mixed.lastMessageAt, "2026-01-02T00:00:00Z");
});

test("deleting one draft message in an Inbox thread leaves the mailbox alone", () => {
  const before = cache([conv("inbox", { mailbox: "inbox", inboxTab: "primary" })], {
    inbox: [msg("i1", "inbox", "2026-01-01T00:00:00Z"), msg("i2", "inbox", "2026-01-02T00:00:00Z", { isDraft: true })],
  });
  const removal = removeDraftMessages(before, "inbox", ["i2"]);
  assert.deepEqual(removal.cache.messages.inbox!.map((m) => m.id), ["i1"]);
  assert.equal(removal.cache.conversations[0]!.mailbox, "inbox");
  assert.equal(removal.cache.conversations[0]!.inboxTab, "primary");
});

test("nothing to delete is a no-op", () => {
  const before = fixture();
  const removal = removeDraftMessages(before, "other");
  assert.equal(removal.removed.length, 0);
  assert.equal(removal.cache, before);
});

test("deleting the last open draft takes the thread off the Drafts list", () => {
  const before = fixture();
  before.listPrefixes = { "box:drafts": ["t-only", "t-mixed", "t-other"] };
  const removal = removeDraftMessages(before, "mixed");
  assert.deepEqual(removal.cache.listPrefixes?.["box:drafts"], ["t-only", "t-other"]);
  const restored = removal.restore()(removal.cache);
  assert.deepEqual(restored.listPrefixes?.["box:drafts"], ["t-only", "t-mixed", "t-other"]);
});

test("a failed delete restores the removed draft, conversation and mailbox", () => {
  const before = fixture();
  const only = removeDraftMessages(before, "only");
  const restored = only.restore()(only.cache);
  assert.deepEqual(restored.conversations.map((c) => c.id), ["only", "mixed", "other"]);
  assert.deepEqual(restored.messages.only!.map((m) => m.id), ["d1"]);

  const mixed = removeDraftMessages(before, "mixed");
  const back = mixed.restore()(mixed.cache);
  const conversation = back.conversations.find((c) => c.id === "mixed")!;
  assert.equal(conversation.mailbox, "drafts");
  assert.equal(conversation.lastMessageAt, "2026-01-03T00:00:00Z");
  assert.deepEqual(back.messages.mixed!.map((m) => m.id), ["r1", "r2", "d2"]);
});

test("restore puts back only the drafts that failed", () => {
  const before = cache([conv("two")], {
    two: [
      msg("a", "two", "2026-01-01T00:00:00Z", { isDraft: true }),
      msg("b", "two", "2026-01-02T00:00:00Z", { isDraft: true }),
    ],
  });
  const removal = removeDraftMessages(before, "two");
  assert.equal(removal.removedConversation, true);
  const back = removal.restore([removal.removed[1]!])(removal.cache);
  assert.deepEqual(back.messages.two!.map((m) => m.id), ["b"]);
  assert.equal(removal.restore([])(removal.cache), removal.cache);
});

function fakeClient(drafts: Record<string, string>, failures: Record<string, Error> = {}): DraftDeleteClient & { deleted: string[]; lookups: string[][] } {
  const deleted: string[] = [];
  const lookups: string[][] = [];
  return {
    deleted,
    lookups,
    async draftIdsForMessages(ids) {
      lookups.push(ids);
      return new Map(ids.flatMap((id) => (drafts[id] ? [[id, drafts[id]!] as [string, string]] : [])));
    },
    async deleteDraft(id) {
      if (failures[id]) throw failures[id];
      deleted.push(id);
    },
  };
}

test("deleteGmailDrafts resolves draft ids in one lookup and deletes each by draft id", async () => {
  const client = fakeClient({ "g-a": "r-a", "g-b": "r-b" });
  const result = await deleteGmailDrafts(client, [
    msg("a", "c", "2026-01-01T00:00:00Z", { isDraft: true }),
    msg("b", "c", "2026-01-02T00:00:00Z", { isDraft: true }),
  ]);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(client.lookups, [["g-a", "g-b"]]);
  assert.deepEqual(client.deleted, ["r-a", "r-b"]);
});

test("a draft already deleted elsewhere (no draft id, or a 404) counts as deleted", async () => {
  const client = fakeClient({ "g-b": "r-b" }, { "r-b": new GmailAPIError(404, "Requested entity was not found.") });
  const result = await deleteGmailDrafts(client, [
    msg("a", "c", "2026-01-01T00:00:00Z", { isDraft: true }),
    msg("b", "c", "2026-01-02T00:00:00Z", { isDraft: true }),
  ]);
  assert.deepEqual(result.failed, []);
  assert.equal(result.error, undefined);
});

test("a real failure reports only the drafts that failed", async () => {
  const boom = new GmailAPIError(500, "backend error");
  const client = fakeClient({ "g-a": "r-a", "g-b": "r-b" }, { "r-b": boom });
  const a = msg("a", "c", "2026-01-01T00:00:00Z", { isDraft: true });
  const b = msg("b", "c", "2026-01-02T00:00:00Z", { isDraft: true });
  const result = await deleteGmailDrafts(client, [a, b]);
  assert.deepEqual(result.failed.map((m) => m.id), ["b"]);
  assert.equal(result.error, boom);
  assert.deepEqual(client.deleted, ["r-a"]);
});

test("a failed lookup fails every draft and deletes nothing", async () => {
  const boom = new Error("offline");
  const client: DraftDeleteClient = {
    async draftIdsForMessages() {
      throw boom;
    },
    async deleteDraft() {
      throw new Error("must not be called");
    },
  };
  const result = await deleteGmailDrafts(client, [msg("a", "c", "2026-01-01T00:00:00Z", { isDraft: true })]);
  assert.deepEqual(result.failed.map((m) => m.id), ["a"]);
  assert.equal(result.error, boom);
});
