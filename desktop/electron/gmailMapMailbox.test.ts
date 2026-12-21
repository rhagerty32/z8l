import assert from "node:assert/strict";
import test from "node:test";
import type { GmailThread } from "./gmailApi.js";
import { mailboxFromLabels, mapThreads, threadMailboxFromMessageLabels } from "./gmailMap.js";

const ME = "me@example.com";

function msg(id: string, labels: string[], ts = 1, extra: Record<string, string> = {}) {
  return {
    id,
    threadId: "t1",
    internalDate: String(ts),
    labelIds: labels,
    snippet: "hi",
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: extra.From ?? "Maya <maya@northline.co>" },
        { name: "To", value: extra.To ?? ME },
        { name: "Subject", value: extra.Subject ?? "Hello" },
      ],
      body: { data: Buffer.from("hello").toString("base64url") },
    },
  };
}

function map(messages: ReturnType<typeof msg>[], partial = true) {
  return mapThreads([{ id: "t1", messages }] as unknown as GmailThread[], ME, partial);
}

test("mailboxFromLabels still treats a single trashed message as trash", () => {
  assert.equal(mailboxFromLabels(new Set(["TRASH", "INBOX"])), "trash");
  assert.equal(mailboxFromLabels(new Set(["INBOX"])), "inbox");
  assert.equal(mailboxFromLabels(new Set(["SPAM"])), "spam");
});

test("threadMailboxFromMessageLabels restores Inbox when any message is not trashed", () => {
  assert.equal(threadMailboxFromMessageLabels([["TRASH"], ["INBOX", "UNREAD"]]), "inbox");
  assert.equal(threadMailboxFromMessageLabels([["TRASH"], ["SENT"]]), "sent");
  assert.equal(threadMailboxFromMessageLabels([["TRASH"], []]), "archive");
  assert.equal(threadMailboxFromMessageLabels([["TRASH"], ["TRASH", "INBOX"]]), "inbox");
  assert.equal(threadMailboxFromMessageLabels([["TRASH"], ["TRASH"]]), "trash");
  assert.equal(threadMailboxFromMessageLabels([["SPAM"], ["TRASH"]]), "spam");
});

test("mapThreads: a new Inbox reply on a trashed thread lands in Inbox", () => {
  const out = map([
    msg("old", ["TRASH"], 1),
    msg("reply", ["INBOX", "UNREAD"], 2, { From: "Maya <maya@northline.co>" }),
  ]);
  const conversation = out.conversations[0]!;
  assert.equal(conversation.mailbox, "inbox");
  assert.equal(conversation.inboxTab, "primary");
  assert.equal(conversation.unread, true);
  assert.equal(out.messages[conversation.id]?.length, 2);
});

test("mapThreads: a thread stays in Trash only when every message is trashed", () => {
  const out = map([msg("a", ["TRASH"], 1), msg("b", ["TRASH"], 2)]);
  assert.equal(out.conversations[0]!.mailbox, "trash");
  assert.equal(out.conversations[0]!.inboxTab, null);
});

test("mapThreads: mixed trash + sent (no Inbox) follows the live messages", () => {
  const out = map([msg("old", ["TRASH"], 1), msg("mine", ["SENT"], 2, { From: `Me <${ME}>` })]);
  assert.equal(out.conversations[0]!.mailbox, "sent");
});
