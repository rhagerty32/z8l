import assert from "node:assert/strict";
import test from "node:test";
import type { GmailThread } from "./gmailApi.js";
import { mapThreads } from "./gmailMap.js";

const ME = "me@example.com";

function msg(
  id: string,
  labels: string[],
  extra: Record<string, string> = {},
) {
  return {
    id,
    threadId: "t1",
    internalDate: "1",
    labelIds: labels,
    snippet: "hi",
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: extra.From ?? "Maya <maya@northline.co>" },
        { name: "To", value: extra.To ?? ME },
        { name: "Subject", value: extra.Subject ?? "Hello" },
        ...(extra["List-Id"] ? [{ name: "List-Id", value: extra["List-Id"] }] : []),
        ...(extra["Delivered-To"] ? [{ name: "Delivered-To", value: extra["Delivered-To"] }] : []),
      ],
      body: { data: Buffer.from("hello").toString("base64url") },
    },
  };
}

test("mapThreads keeps IMPORTANT, List-Id, and Delivered-To", () => {
  const out = mapThreads(
    [
      {
        id: "t1",
        messages: [
          msg("a", ["INBOX", "IMPORTANT", "UNREAD"], {
            "List-Id": "Clients <clients.example.com>",
            "Delivered-To": "alias@example.com",
          }),
        ],
      },
    ] as unknown as GmailThread[],
    ME,
    true,
  );
  const conversation = out.conversations[0]!;
  const message = out.messages[conversation.id]?.[0];
  assert.equal(conversation.important, true);
  assert.equal(message?.listId, "Clients <clients.example.com>");
  assert.equal(message?.deliveredTo, "alias@example.com");
});

test("mapThreads leaves important false when Gmail did not mark IMPORTANT", () => {
  const out = mapThreads(
    [{ id: "t1", messages: [msg("a", ["INBOX"])] }] as unknown as GmailThread[],
    ME,
    true,
  );
  assert.equal(out.conversations[0]!.important, false);
  assert.equal(out.messages[out.conversations[0]!.id]?.[0]?.listId, undefined);
});
