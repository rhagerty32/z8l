import assert from "node:assert/strict";
import test from "node:test";
import type { Message } from "./types";
import {
  isHiddenReaction,
  reactionBlockFor,
  reactionEmailsFor,
  reactionRecipients,
  shownThreadMessages,
  visibleThreadMessages,
} from "./reactionRules.ts";
import { reactionChipsFor } from "./reactionChips.ts";

const viewer = { selfEmails: ["me@example.com", "alias@example.com"] };

function msg(id: string, over: Partial<Message> = {}): Message {
  return {
    id,
    conversationID: "c1",
    from: "marco@example.com",
    sentAt: "2026-12-07T10:00:00Z",
    body: "",
    recipientEmails: ["me@example.com"],
    attachments: [],
    rfcMessageID: `${id}@x`,
    ...over,
  };
}

test("a reply draft stays out of the thread once a real message is there", () => {
  const sent = msg("m1");
  const draft = msg("d1", { isDraft: true, body: "still writing" });
  const scheduled = msg("s1", { isDraft: true, scheduledAt: "2026-12-12T15:00:00Z" });
  assert.deepEqual(visibleThreadMessages([sent, draft, scheduled]).map((m) => m.id), ["m1", "s1"]);
  assert.deepEqual(visibleThreadMessages([draft]).map((m) => m.id), ["d1"]);
  assert.deepEqual(shownThreadMessages([sent, draft]).map((m) => m.id), ["m1"]);
  assert.deepEqual(shownThreadMessages([draft]).map((m) => m.id), []);
});

test("reaction emails that point at a message in the thread are hidden; orphans stay", () => {
  const target = msg("m1");
  const reaction = msg("m2", { reaction: { emoji: "👍", to: "m1@x" } });
  const orphan = msg("m3", { reaction: { emoji: "🎉", to: "gone@x" } });
  const thread = [target, reaction, orphan];
  assert.equal(isHiddenReaction(reaction, thread), true);
  assert.equal(isHiddenReaction(orphan, thread), false);
  assert.deepEqual(visibleThreadMessages(thread).map((m) => m.id), ["m1", "m3"]);
  assert.deepEqual(reactionEmailsFor(target, thread).map((m) => m.id), ["m2"]);
});

test("Gmail's limits: list, more than 20 recipients, Bcc, alias, custom Reply-To, drafts", () => {
  const t = (m: Message) => reactionBlockFor(m, [m], viewer);
  assert.equal(t(msg("a")), null);
  assert.equal(t(msg("a", { reaction: { list: true } })), "mailing-list");
  assert.equal(t(msg("a", { reaction: { sentTo: 21 } })), "too-many-recipients");
  assert.equal(t(msg("a", { reaction: { sentTo: 20 } })), null);
  assert.equal(t(msg("a", { recipientEmails: ["other@example.com"] })), "bcc");
  assert.equal(t(msg("a", { from: "alias@example.com", fromSelf: true, recipientEmails: ["x@example.com"] })), "alias");
  assert.equal(t(msg("a", { replyTo: ["help@example.com"] })), "custom-reply-to");
  assert.equal(t(msg("a", { replyTo: ["marco@example.com"] })), null);
  assert.equal(t(msg("a", { isDraft: true })), "draft");
  assert.equal(t(msg("a", { rfcMessageID: undefined })), "no-message-id");
});

test("you can't react to a reaction, repeat your emoji, or pass 20 of your own", () => {
  const target = msg("m1");
  const reaction = msg("r1", { from: "me@example.com", reaction: { emoji: "👍", to: "m1@x" } });
  assert.equal(reactionBlockFor(reaction, [target, reaction], viewer), "reaction-email");
  assert.equal(reactionBlockFor(target, [target, reaction], viewer, "👍"), "already-reacted");
  assert.equal(reactionBlockFor(target, [target, reaction], viewer, "🎉"), null);
  const many = Array.from({ length: 20 }, (_, i) =>
    msg(`r${i}`, { from: "me@example.com", reaction: { emoji: `e${i}`, to: "m1@x" } }),
  );
  assert.equal(reactionBlockFor(target, [target, ...many], viewer, "🔥"), "too-many-reactions");
});

test("a reaction is reply-all: sender in To, the rest in Cc, never you", () => {
  const incoming = msg("m1", { recipientEmails: ["me@example.com", "sam@example.com"] });
  assert.deepEqual(reactionRecipients(incoming, viewer), { to: ["marco@example.com"], cc: ["sam@example.com"] });
  const mine = msg("m2", { from: "me@example.com", recipientEmails: ["marco@example.com", "sam@example.com"] });
  assert.deepEqual(reactionRecipients(mine, viewer), { to: ["marco@example.com", "sam@example.com"], cc: [] });
});

test("chips group by emoji, name who reacted, and keep your pending chip", () => {
  const target = msg("m1");
  const theirs = msg("r1", { from: "marco@example.com", reaction: { emoji: "👍", to: "m1@x" } });
  const mine = msg("r2", { from: "me@example.com", reaction: { emoji: "👍", to: "m1@x" } });
  const chips = reactionChipsFor(
    target,
    [target, theirs, mine],
    viewer,
    [{ messageID: "m1", emoji: "🎉", state: "pending" }],
    [],
    () => "Marco",
  );
  assert.deepEqual(
    chips.map((c) => [c.emoji, c.count, c.names, c.mine, c.pending]),
    [
      ["👍", 2, ["You", "Marco"], true, false],
      ["🎉", 1, ["You"], true, true],
    ],
  );
});

test("a sent reaction in the local cache is not doubled once Gmail's copy is in the thread", () => {
  const target = msg("m1");
  const mine = msg("r2", { from: "me@example.com", gmailMessageID: "g-9", reaction: { emoji: "❤️", to: "m1@x" } });
  const chips = reactionChipsFor(target, [target, mine], viewer, [], [{ messageID: "m1", emoji: "❤️", gmailMessageID: "g-9" }], () => "Me");
  assert.equal(chips.length, 1);
  assert.equal(chips[0]!.count, 1);
});
