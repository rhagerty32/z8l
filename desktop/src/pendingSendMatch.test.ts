import assert from "node:assert/strict";
import test from "node:test";
import {
  matchPendingSendsToGmail,
  pendingSendBodiesMatch,
  PENDING_SEND_SLACK_MS,
} from "../electron/pendingSendMatch.ts";
import type { Message } from "./types.ts";

const ME = "me@example.com";
const ALIAS = "alias@example.com";
const SELF = [ME, ALIAS];

function bubble(patch: Partial<Message> & Pick<Message, "id" | "sentAt">): Message {
  return {
    conversationID: "c1",
    from: ME,
    body: "hello",
    recipientEmails: ["ada@example.com"],
    attachments: [],
    ...patch,
  };
}

test("a Gmail copy covers the local send from the same account", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "just sent" });
  const gmail = bubble({
    id: "real",
    sentAt: "2026-01-01T00:00:02.000Z",
    gmailMessageID: "m-new",
    body: "just sent",
  });
  const matched = matchPendingSendsToGmail([local], [gmail], SELF);
  assert.equal(matched.get("local")?.id, "real");
});

test("a send-as alias Gmail copy covers the local send that used the account address", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "alias reply" });
  const gmail = bubble({
    id: "real",
    sentAt: "2026-01-01T00:00:01.000Z",
    from: ALIAS,
    fromSelf: true,
    gmailMessageID: "m-alias",
    body: "alias reply",
  });
  const matched = matchPendingSendsToGmail([local], [gmail], SELF);
  assert.equal(matched.get("local")?.id, "real");
});

test("two quick replies in the same thread match one-to-one and do not collapse", () => {
  const first = bubble({ id: "local-1", sentAt: "2026-01-01T00:00:00.000Z", body: "first reply" });
  const second = bubble({ id: "local-2", sentAt: "2026-01-01T00:00:03.000Z", body: "second reply" });
  const gmailFirst = bubble({
    id: "real-1",
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-1",
    body: "first reply",
  });
  const gmailSecond = bubble({
    id: "real-2",
    sentAt: "2026-01-01T00:00:04.000Z",
    gmailMessageID: "m-2",
    body: "second reply",
  });
  const matched = matchPendingSendsToGmail([first, second], [gmailFirst, gmailSecond], SELF);
  assert.equal(matched.size, 2);
  assert.equal(matched.get("local-1")?.id, "real-1");
  assert.equal(matched.get("local-2")?.id, "real-2");
});

test("one Gmail copy covers only one of two identical local replies", () => {
  const first = bubble({ id: "local-1", sentAt: "2026-01-01T00:00:00.000Z", body: "same text" });
  const second = bubble({ id: "local-2", sentAt: "2026-01-01T00:00:02.000Z", body: "same text" });
  const gmail = bubble({
    id: "real-1",
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-1",
    body: "same text",
  });
  const matched = matchPendingSendsToGmail([first, second], [gmail], SELF);
  assert.equal(matched.size, 1);
  assert.equal(matched.has("local-1"), true);
  assert.equal(matched.has("local-2"), false);
});

test("a different body does not collapse two nearby sends", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "please review" });
  const other = bubble({
    id: "real",
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-other",
    body: "thanks again",
  });
  const matched = matchPendingSendsToGmail([local], [other], SELF);
  assert.equal(matched.size, 0);
});

test("HTML local body matches a Gmail snippet of the same send", () => {
  assert.equal(
    pendingSendBodiesMatch(
      bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "<p>Ship the patch today.</p>" }),
      bubble({
        id: "real",
        sentAt: "2026-01-01T00:00:01.000Z",
        gmailMessageID: "m-1",
        body: "Ship the patch today.",
        isPartial: true,
      }),
    ),
    true,
  );
});

test("a Gmail copy older than the merge slack does not cover the local send", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:03:00.000Z", body: "later" });
  const gmail = bubble({
    id: "real",
    sentAt: new Date(Date.parse(local.sentAt) - PENDING_SEND_SLACK_MS - 1).toISOString(),
    gmailMessageID: "m-old",
    body: "later",
  });
  const matched = matchPendingSendsToGmail([local], [gmail], SELF);
  assert.equal(matched.size, 0);
});

test("mail from someone else never covers a local send", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "hello" });
  const inbound = bubble({
    id: "in",
    sentAt: "2026-01-01T00:00:01.000Z",
    from: "ada@example.com",
    gmailMessageID: "m-in",
    body: "hello",
  });
  const matched = matchPendingSendsToGmail([local], [inbound], SELF);
  assert.equal(matched.size, 0);
});
