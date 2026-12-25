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

test("SPAM+INBOX lands in Inbox (and keeps inSpam for the Spam list)", () => {
  const out = map([msg("a", ["SPAM", "INBOX", "UNREAD"], 1)]);
  assert.equal(out.conversations[0]!.mailbox, "inbox");
  assert.equal(out.conversations[0]!.inboxTab, "primary");
  assert.equal((out.conversations[0] as { inSpam?: boolean }).inSpam, true);
  assert.equal(threadMailboxFromMessageLabels([["SPAM"], ["INBOX"]]), "inbox");
  assert.equal(mailboxFromLabels(new Set(["SPAM", "INBOX"])), "inbox");
});

test("tab comes from the latest INBOX message, not a later sent reply", () => {
  const out = map([
    msg("promo", ["INBOX", "CATEGORY_PROMOTIONS"], 1),
    msg("mine", ["SENT"], 2, { From: `Me <${ME}>` }),
  ]);
  assert.equal(out.conversations[0]!.mailbox, "inbox");
  assert.equal(out.conversations[0]!.inboxTab, "promotions");
});

test("uncategorised inbox mail is Primary", () => {
  const out = map([msg("a", ["INBOX"], 1), msg("mine", ["SENT"], 2, { From: `Me <${ME}>` })]);
  assert.equal(out.conversations[0]!.inboxTab, "primary");
});

test("trashed copies do not resurrect labels, star, importance, or unread", () => {
  const out = map([
    msg("old", ["TRASH", "UNREAD", "STARRED", "IMPORTANT", "Label_9"], 1),
    msg("live", ["INBOX"], 2),
  ]);
  const conversation = out.conversations[0]!;
  assert.equal(conversation.mailbox, "inbox");
  assert.equal(conversation.unread, false);
  assert.equal(conversation.starred, false);
  assert.equal(conversation.important, false);
  assert.deepEqual(conversation.userLabelIDs, []);
});

test("an all-trashed thread keeps its labels and unread in Trash", () => {
  const out = map([msg("a", ["TRASH", "UNREAD", "Label_9"], 1)]);
  assert.equal(out.conversations[0]!.mailbox, "trash");
  assert.equal(out.conversations[0]!.unread, true);
  assert.deepEqual(out.conversations[0]!.userLabelIDs, ["Label_9"]);
});

test("mapThreads dedupes duplicate thread ids and isolates a poison thread", () => {
  const good = { id: "t-good", messages: [msg("a", ["INBOX"], 1)] };
  const poison = {
    id: "t-poison",
    messages: [{ id: "x", labelIds: ["INBOX"], internalDate: "1700000000000", payload: { headers: {} } }],
  };
  const out = mapThreads([good, good, poison] as unknown as GmailThread[], ME, true);
  assert.equal(out.conversations.length, 1, "duplicate good thread collapses to one");
  assert.deepEqual(out.failedThreadIDs, ["t-poison"], "poison thread parks instead of failing the batch");
});

test("a malformed internalDate maps instead of throwing the whole batch", () => {
  const out = mapThreads(
    [
      {
        id: "t1",
        messages: [
          {
            id: "a",
            threadId: "t1",
            labelIds: ["INBOX"],
            internalDate: "garbage",
            snippet: "hi",
            payload: { headers: [{ name: "From", value: "Maya <maya@northline.co>" }] },
          },
        ],
      },
    ] as unknown as GmailThread[],
    ME,
    true,
  );
  assert.equal(out.conversations.length, 1);
  assert.equal(Object.values(out.messages)[0]![0]!.sentAt, "1970-01-01T00:00:00.000Z");
});

test("body parts decode in their declared charset, not forced UTF-8", () => {
  // "café" in iso-8859-1: 63 61 66 e9
  const data = Buffer.from([0x63, 0x61, 0x66, 0xe9]).toString("base64url");
  const out = mapThreads(
    [
      {
        id: "t1",
        messages: [
          {
            id: "a",
            threadId: "t1",
            labelIds: ["INBOX"],
            internalDate: "1700000000000",
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "Maya <maya@northline.co>" },
                { name: "Content-Type", value: "text/plain; charset=iso-8859-1" },
              ],
              body: { data },
            },
          },
        ],
      },
    ] as unknown as GmailThread[],
    ME,
    false,
  );
  assert.match(Object.values(out.messages)[0]![0]!.body, /café/);
});

test("a letter behind an attachmentId stays partial with the snippet as body", () => {
  const out = mapThreads(
    [
      {
        id: "t1",
        messages: [
          {
            id: "a",
            threadId: "t1",
            labelIds: ["INBOX"],
            internalDate: "1700000000000",
            snippet: "the start of the letter",
            payload: {
              mimeType: "multipart/mixed",
              headers: [{ name: "From", value: "Maya <maya@northline.co>" }],
              parts: [
                {
                  mimeType: "text/plain",
                  headers: [],
                  body: { attachmentId: "att-1", size: 900_000 },
                },
              ],
            },
          },
        ],
      },
    ] as unknown as GmailThread[],
    ME,
    false,
  );
  const message = Object.values(out.messages)[0]![0]!;
  assert.equal(message.isPartial, true);
  assert.equal(message.body, "the start of the letter");
});

test("a text attachment is not taken as the letter; later text segments are kept", () => {
  const b64 = (text: string) => Buffer.from(text).toString("base64url");
  const out = mapThreads(
    [
      {
        id: "t1",
        messages: [
          {
            id: "a",
            threadId: "t1",
            labelIds: ["INBOX"],
            internalDate: "1700000000000",
            payload: {
              mimeType: "multipart/mixed",
              headers: [{ name: "From", value: "Maya <maya@northline.co>" }],
              parts: [
                { mimeType: "text/plain", filename: "notes.txt", headers: [], body: { data: b64("FILE CONTENT") } },
                { mimeType: "text/plain", headers: [], body: { data: b64("Dear team,") } },
                { mimeType: "text/plain", headers: [], body: { data: b64("second segment") } },
              ],
            },
          },
        ],
      },
    ] as unknown as GmailThread[],
    ME,
    false,
  );
  const body = Object.values(out.messages)[0]![0]!.body;
  assert.match(body, /Dear team,/);
  assert.match(body, /second segment/);
  assert.doesNotMatch(body, /FILE CONTENT/);
});
