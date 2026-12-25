import assert from "node:assert/strict";
import test from "node:test";
import { redistributeForks } from "./forks.js";
import type { Conversation, Message } from "./types.js";

function conversation(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id,
    accountID: "me@x.com",
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Thread",
    participantEmails: ["me@x.com", "a@x.com", "b@x.com"],
    lastMessageAt: "2026-12-01T10:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: "t1",
    ...extra,
  };
}

function message(id: string, from: string, to: string[], extra: Partial<Message> = {}): Message {
  return {
    id,
    conversationID: "parent",
    from,
    sentAt: "2026-12-01T10:00:00.000Z",
    body: "hi",
    recipientEmails: to,
    attachments: [],
    gmailMessageID: `g-${id}`,
    ...extra,
  };
}

const fork = () =>
  conversation("fork", {
    forkParentID: "parent",
    forkMessageIDs: ["m1"],
    participantEmails: ["me@x.com", "a@x.com"],
    localTitle: "A only",
  });

test("cold redistribution preserves claimed ids and audience, propagates mailbox", () => {
  const parent = conversation("parent", { mailbox: "archive", inboxTab: null });
  const out = redistributeForks({ conversations: [parent, fork()], messages: {} });
  const next = out.conversations.find((c) => c.id === "fork")!;
  assert.deepEqual(next.forkMessageIDs, ["m1"], "claimed ids survive a spilled parent");
  assert.deepEqual(next.participantEmails, ["me@x.com", "a@x.com"]);
  assert.equal(next.mailbox, "archive", "fork follows the parent out of the inbox");
});

test("partial load keeps missing claimed ids and does not expand the audience", () => {
  const parent = conversation("parent");
  const messages = {
    parent: [
      message("m2", "b@x.com", ["me@x.com", "a@x.com"]), // cc'd a: not fork-only
      message("m3", "a@x.com", ["me@x.com", "c@x.com"]), // c is outside the audience
    ],
  };
  const out = redistributeForks({ conversations: [parent, fork()], messages });
  const next = out.conversations.find((c) => c.id === "fork")!;
  assert.ok(next.forkMessageIDs?.includes("m1"), "spilled claimed message is not forgotten");
  assert.deepEqual(next.participantEmails, ["me@x.com", "a@x.com"], "audience does not creep");
});

test("a fork whose parent is gone is promoted, not hidden", () => {
  const out = redistributeForks({ conversations: [fork()], messages: { fork: [message("m1", "a@x.com", ["me@x.com"])] } });
  assert.equal(out.conversations[0]?.forkParentID, undefined);
});

test("fork unread and lastMessageAt recompute from claimed messages", () => {
  const parent = conversation("parent");
  const messages = {
    parent: [
      message("m1", "a@x.com", ["me@x.com"], { unread: true, sentAt: "2026-12-02T10:00:00.000Z" }),
      message("m2", "b@x.com", ["me@x.com", "a@x.com"], { sentAt: "2026-12-03T10:00:00.000Z" }),
    ],
  };
  const out = redistributeForks({ conversations: [parent, fork()], messages });
  const next = out.conversations.find((c) => c.id === "fork")!;
  assert.equal(next.unread, true);
  assert.equal(next.lastMessageAt, "2026-12-02T10:00:00.000Z");
  assert.deepEqual(out.messages.fork?.map((m) => m.id), ["m1"]);
  assert.deepEqual(out.messages.parent?.map((m) => m.id), ["m2"]);
});
