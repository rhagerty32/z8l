import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeNoReplyNote } from "./waitingNote.ts";
import type { Conversation, Message } from "./types.ts";

const store = new Map<string, string>();
try {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
} catch {
  // Another suite already installed a localStorage mock.
}
try {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      documentElement: {
        dataset: {},
        style: { setProperty: () => {} },
        getAttribute: () => null,
        setAttribute: () => {}, removeAttribute: () => {},
        classList: { toggle: () => {}, add: () => {}, remove: () => {} },
      },
    },
  });
} catch {
  // Another suite already installed a document mock.
}
const { waitingStatus } = await import("./waiting.ts");

test("a bare thanks is not waiting on a reply", () => {
  assert.equal(looksLikeNoReplyNote("Thank you"), true);
  assert.equal(looksLikeNoReplyNote("Thanks!"), true);
  assert.equal(looksLikeNoReplyNote("Sounds good"), true);
  assert.equal(looksLikeNoReplyNote("Got it."), true);
  assert.equal(looksLikeNoReplyNote("Perfect"), true);
});

test("a thanks with a signoff or a greeting is still just a thanks", () => {
  assert.equal(looksLikeNoReplyNote("Thanks!\n\nRyan"), true);
  assert.equal(looksLikeNoReplyNote("Hey Ryan,\n\nThank you.\n\nBest,\nRyan Hagerty"), true);
  assert.equal(looksLikeNoReplyNote("Thanks for the update."), true);
});

test("an ask stays waiting even when thanks is on the next line", () => {
  assert.equal(
    looksLikeNoReplyNote("Hey can you get me this thing sometime this week?\n\nThanks!"),
    false,
  );
  assert.equal(looksLikeNoReplyNote("Thanks, can you send the invoice?"), false);
  assert.equal(looksLikeNoReplyNote("Sounds good, let me know if anything changes"), false);
});

test("a longer note that happens to end in thanks still waits", () => {
  assert.equal(looksLikeNoReplyNote("I'll send the deck tomorrow.\n\nThanks!"), false);
});

test("waiting sees send-as aliases, archived threads, and ignores drafts/Cc", () => {
  const conversation: Conversation = {
    id: "w1",
    accountID: "me@example.com",
    mailbox: "archive",
    inboxTab: null,
    subject: "Proposal",
    participantEmails: ["alias@example.com", "sam@example.com"],
    lastMessageAt: new Date().toISOString(),
    unread: false,
    localTitle: null,
    pinnedAt: null,
  };
  const sent: Message = {
    id: "m1",
    conversationID: "w1",
    from: "alias@example.com",
    sentAt: new Date().toISOString(),
    body: "Can you review this?",
    recipientEmails: ["sam@example.com", "cc@example.com"],
    toEmails: ["sam@example.com"],
    ccEmails: ["cc@example.com"],
    attachments: [],
  };
  const draft: Message = { ...sent, id: "m2", isDraft: true, body: "draft" };
  const ctx = {
    accountEmail: "me@example.com",
    selfEmails: ["alias@example.com"],
    messages: { w1: [sent, draft] },
  };
  assert.equal(waitingStatus(conversation, ctx), "waiting");
  // Cc-only: nobody owes a reply.
  const ccOnly: Message = { ...sent, toEmails: [], recipientEmails: ["cc@example.com"] };
  assert.equal(waitingStatus(conversation, { ...ctx, messages: { w1: [ccOnly] } }), null);
  // A reply on top ends the wait even with a draft above it.
  const reply: Message = { ...sent, id: "m3", from: "sam@example.com", recipientEmails: ["me@example.com"], toEmails: ["me@example.com"], ccEmails: [] };
  assert.equal(waitingStatus(conversation, { ...ctx, messages: { w1: [sent, reply, draft] } }), null);
});
