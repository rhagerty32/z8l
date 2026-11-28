import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { Conversation, Message } from "./types.ts";

let clipboard: string[] = [];
let clipboardFails = false;
const lookups: [string, string][] = [];
let lookupResult: string | null = null;
const win: { z8l?: unknown } = {};
Object.defineProperty(globalThis, "window", { value: win, configurable: true });
Object.defineProperty(globalThis, "navigator", {
  value: {
    platform: "MacIntel",
    clipboard: {
      writeText: async (text: string) => {
        if (clipboardFails) throw new Error("denied");
        clipboard.push(text);
      },
    },
  },
  configurable: true,
});

const { copyLatestMessageLink, copyMessageLink, copyThreadLink } = await import("./copyLinks.ts");
const { getActionToasts, resetActionToasts } = await import("./actionToast.ts");

function conversation(extra: Partial<Conversation> = {}): Conversation {
  return {
    id: "c1",
    accountID: "me@example.com",
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Hi",
    participantEmails: [],
    lastMessageAt: "2026-11-01T10:00:00Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: "18c2f3a9b7d4e510",
    ...extra,
  };
}

function message(id: string, extra: Partial<Message> = {}): Message {
  return { id, conversationID: "c1", from: "a@b.co", sentAt: "2026-11-01T10:00:00Z", body: "", recipientEmails: [], attachments: [], ...extra };
}

beforeEach(() => {
  clipboard = [];
  clipboardFails = false;
  lookups.length = 0;
  lookupResult = null;
  win.z8l = {
    messageRfcID: async (conversationID: string, messageID: string) => {
      lookups.push([conversationID, messageID]);
      return lookupResult;
    },
  };
  resetActionToasts();
});

test("copying a thread link writes the Gmail URL and shows a Copied toast", async () => {
  assert.equal(await copyThreadLink(conversation()), true);
  assert.deepEqual(clipboard, ["https://mail.google.com/mail/u/0/#all/18c2f3a9b7d4e510"]);
  assert.equal(getActionToasts()[0]?.verb, "Copied thread link");
  assert.equal(getActionToasts()[0]?.tone, undefined);
});

test("a thread with no Gmail id, or a fork, says so and copies nothing", async () => {
  assert.equal(await copyThreadLink(conversation({ gmailThreadID: undefined })), false);
  assert.equal(await copyThreadLink(conversation({ forkParentID: "p" })), false);
  assert.equal(await copyThreadLink(undefined), false);
  assert.deepEqual(clipboard, []);
  assert.ok(getActionToasts().every((toast) => toast.tone === "error"));
});

test("a message with a stored Message-ID is linked without any lookup", async () => {
  assert.equal(await copyMessageLink("c1", message("m1", { rfcMessageID: "abc=1@mail.gmail.com" })), true);
  assert.deepEqual(clipboard, ["https://mail.google.com/mail/u/0/#search/rfc822msgid:abc%3D1%40mail.gmail.com"]);
  assert.equal(lookups.length, 0);
  assert.equal(getActionToasts()[0]?.verb, "Copied message link");
});

test("a message without one is fetched once through the main process, then remembered", async () => {
  lookupResult = "late@example.com";
  const m = message("m2");
  assert.equal(await copyMessageLink("c1", m), true);
  assert.equal(await copyMessageLink("c1", m), true);
  assert.deepEqual(lookups, [["c1", "m2"]]);
  assert.equal(clipboard.length, 2);
  assert.equal(clipboard[0], "https://mail.google.com/mail/u/0/#search/rfc822msgid:late%40example.com");
});

test("when no Message-ID can be found it fails with an error toast and copies nothing", async () => {
  assert.equal(await copyMessageLink("c1", message("m3")), false);
  assert.deepEqual(clipboard, []);
  assert.equal(getActionToasts()[0]?.tone, "error");
});

test("a clipboard failure is reported, not swallowed", async () => {
  clipboardFails = true;
  assert.equal(await copyThreadLink(conversation()), false);
  assert.equal(getActionToasts()[0]?.verb, "Could not copy thread link");
});

test("thread-level message link points at the newest sent message", async () => {
  const list = [
    message("old", { rfcMessageID: "old@x.io", sentAt: "2026-11-01T10:00:00Z" }),
    message("new", { rfcMessageID: "new@x.io", sentAt: "2026-11-02T10:00:00Z" }),
    message("draft", { rfcMessageID: "draft@x.io", sentAt: "2026-11-03T10:00:00Z", isDraft: true }),
  ];
  await copyLatestMessageLink("c1", list);
  assert.equal(clipboard[0], "https://mail.google.com/mail/u/0/#search/rfc822msgid:new%40x.io");
});
