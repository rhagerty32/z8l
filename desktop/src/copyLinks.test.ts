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

const { copyForShortcut, copyLatestMessageLink, copyMessageLink, copyText, copyThreadLink, recipientEmailsForCopy, senderEmailForCopy } = await import("./copyLinks.ts");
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

test("the copy shortcut writes the chosen target", async () => {
  const thread = conversation({ subject: "Lease", participantEmails: ["maya@northline.co"] });
  const list = [message("m", { from: "maya@northline.co", rfcMessageID: "m@x.io", recipientEmails: ["me@example.com"] })];
  const self = new Set(["me@example.com"]);
  assert.equal(await copyForShortcut("thread", thread, list, self), true);
  assert.equal(await copyForShortcut("sender", thread, list, self), true);
  assert.equal(await copyForShortcut("subject", thread, list, self), true);
  assert.deepEqual(clipboard, [
    "https://mail.google.com/mail/u/0/#all/18c2f3a9b7d4e510",
    "maya@northline.co",
    "Lease",
  ]);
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

test("sender prefers the other person, even when you wrote last", () => {
  const self = new Set(["me@example.com"]);
  const thread = conversation({ participantEmails: ["me@example.com", "maya@northline.co"] });
  const list = [
    message("them", { from: "maya@northline.co", sentAt: "2026-11-01T10:00:00Z", recipientEmails: ["me@example.com"] }),
    message("me", { from: "me@example.com", sentAt: "2026-11-02T10:00:00Z", recipientEmails: ["maya@northline.co"] }),
  ];
  assert.equal(senderEmailForCopy(thread, list, self), "maya@northline.co");
  assert.deepEqual(recipientEmailsForCopy(thread, list, self), ["maya@northline.co"]);
});

test("without messages, sender and recipients come from the participants", () => {
  const self = new Set(["me@example.com"]);
  const thread = conversation({ participantEmails: ["me@example.com", "priya@northline.co", "jordan@northline.co"] });
  assert.equal(senderEmailForCopy(thread, [], self), "priya@northline.co");
  assert.deepEqual(recipientEmailsForCopy(thread, [], self), ["me@example.com", "jordan@northline.co"]);
});

test("copying plain text writes it and names what was copied", async () => {
  assert.equal(await copyText("  Q4 offsite  ", "subject"), true);
  assert.deepEqual(clipboard, ["Q4 offsite"]);
  assert.equal(getActionToasts()[0]?.verb, "Copied subject");
});
