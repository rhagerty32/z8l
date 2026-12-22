import assert from "node:assert/strict";
import test from "node:test";
import { GmailSync } from "./gmailSync.js";
import { mergeMessages } from "./messageMerge.js";
import { sentThreadOrder, threadsMissingSentMessages, withheldThreadIDs } from "./sentReconcile.js";
import type { Message } from "./types.js";
import { jsonResponse } from "./testSupport.js";

function bubble(patch: Partial<Message> & Pick<Message, "id" | "sentAt">): Message {
  return {
    conversationID: "c1",
    from: "me@example.com",
    body: "hello",
    recipientEmails: ["ada@example.com"],
    attachments: [],
    ...patch,
  };
}

test("the newest sent message on a known thread is a gap, and an older row for that thread is not", () => {
  const rows = [
    { messageId: "m-new", threadId: "t1" },
    { messageId: "m-old", threadId: "t1" },
    { messageId: "m2", threadId: "t2" },
  ];
  assert.deepEqual(threadsMissingSentMessages(rows, new Set(["m-old", "m2"])), ["t1"]);
  assert.deepEqual(sentThreadOrder(rows), ["t1", "t2"]);
});

test("a short read keeps the local send until Gmail's copy is in the thread", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "just sent" });
  const older = bubble({ id: "old", sentAt: "2025-12-01T00:00:00.000Z", gmailMessageID: "m-old", body: "earlier" });
  const short = mergeMessages([older, local], [older], true);
  assert.deepEqual(short.map((message) => message.id), ["old", "local"]);
  const copy = bubble({ id: "real", sentAt: "2026-01-01T00:00:02.000Z", gmailMessageID: "m-new", body: "just sent" });
  const landed = mergeMessages([older, local], [older, copy], true);
  assert.deepEqual(landed.map((message) => message.id), ["old", "real"]);
});

test("a send-as alias Gmail copy replaces the local send that used the account address", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "alias reply" });
  const copy = bubble({
    id: "real",
    sentAt: "2026-01-01T00:00:02.000Z",
    from: "alias@example.com",
    fromSelf: true,
    gmailMessageID: "m-alias",
    body: "alias reply",
  });
  const landed = mergeMessages([local], [copy], true, ["me@example.com", "alias@example.com"]);
  assert.deepEqual(landed.map((message) => message.id), ["real"]);
});

test("a partial sync drops a leftover local copy once Gmail's full copy is already cached", () => {
  const local = bubble({ id: "local", sentAt: "2026-01-01T00:00:00.000Z", body: "just sent" });
  const full = bubble({
    id: "real",
    sentAt: "2026-01-01T00:00:02.000Z",
    gmailMessageID: "m-new",
    body: "just sent",
    isPartial: false,
  });
  const partial = bubble({
    id: "real",
    sentAt: "2026-01-01T00:00:02.000Z",
    gmailMessageID: "m-new",
    body: "just sent",
    isPartial: true,
  });
  const kept = mergeMessages([local, full], [partial], false);
  assert.deepEqual(kept.map((message) => message.id), ["real"]);
});

test("two quick local replies stay until each Gmail copy lands", () => {
  const first = bubble({ id: "local-1", sentAt: "2026-01-01T00:00:00.000Z", body: "first reply" });
  const second = bubble({ id: "local-2", sentAt: "2026-01-01T00:00:03.000Z", body: "second reply" });
  const copy = bubble({
    id: "real-1",
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-1",
    body: "first reply",
  });
  const landed = mergeMessages([first, second], [copy], true);
  assert.deepEqual(landed.map((message) => message.id), ["real-1", "local-2"]);
});

test("a fetched thread that is missing the message history just added is withheld", () => {
  const required = new Map([["t1", ["m-new"]]]);
  assert.deepEqual(
    withheldThreadIDs([{ id: "t1", messages: [{ id: "m-old" }] }, { id: "t2", messages: [{ id: "m2" }] }], required),
    ["t1"],
  );
  assert.deepEqual(withheldThreadIDs([{ id: "t1", messages: [{ id: "m-new" }] }], required), []);
});

test("a history add that threads.get has not caught up with stays parked and is not saved short", async () => {
  const original = globalThis.fetch;
  let threadReads = 0;
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "history") {
      return jsonResponse({
        history: [{ messagesAdded: [{ message: { id: "m-new", threadId: "t1" } }] }],
        historyId: "1001",
      });
    }
    if (path === "threads/t1") {
      threadReads += 1;
      const id = threadReads === 1 ? "m-old" : "m-new";
      return jsonResponse({
        id: "t1",
        messages: [
          {
            id,
            threadId: "t1",
            labelIds: ["SENT"],
            snippet: "hello",
            internalDate: "1700000000000",
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "Me <me@example.com>" },
                { name: "To", value: "Ada <ada@example.com>" },
                { name: "Subject", value: "Hi" },
              ],
            },
          },
        ],
      });
    }
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const first = await GmailSync.pullChanges("me@example.com", "token", "1000");
    assert.equal(first.conversations.length, 0);
    assert.deepEqual(first.pendingThreadIDs, ["t1"]);
    assert.deepEqual(first.pendingRequired?.t1, ["m-new"]);
    assert.deepEqual(first.withheldThreadIDs, ["t1"]);

    const second = await GmailSync.pullChanges("me@example.com", "token", "1001", {
      pendingOnly: true,
      pendingThreadIDs: first.pendingThreadIDs,
      requiredByThread: new Map(Object.entries(first.pendingRequired ?? {})),
    });
    assert.equal(second.conversations.length, 1);
    assert.deepEqual(second.pendingThreadIDs, []);
    const messages = second.messages[second.conversations[0]!.id] ?? [];
    assert.equal(messages.some((message) => message.gmailMessageID === "m-new"), true);
  } finally {
    globalThis.fetch = original;
  }
});
