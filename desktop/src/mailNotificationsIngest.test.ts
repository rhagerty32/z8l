import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation, Message } from "./types.ts";

const storage = new Map<string, string>();
const shown: { title: string; body: string }[] = [];
try {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      documentElement: {
        dataset: {},
        style: { setProperty: () => {} },
        getAttribute: () => null,
        setAttribute: () => {},
        removeAttribute: () => {},
        classList: { toggle: () => {}, add: () => {}, remove: () => {} },
      },
      hasFocus: () => false,
      createElement: () => ({ width: 0, height: 0, getContext: () => null, toDataURL: () => "" }),
      addEventListener: () => {},
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout,
      clearTimeout,
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      z8l: {
        notificationPolicy: async () => ({ focused: false, remote: false }),
        notificationAccess: async () => ({ supported: true, permission: "granted" }),
        showNotification: async (payload: { title: string; body: string }) => {
          shown.push(payload);
          return { ok: true };
        },
      },
    },
  });
} catch {
  // Another suite already installed mocks.
}

const { ingestMailDelta, ingestMailSnapshot, resetMailNotifications } = await import("./mailNotifications.ts");
const { patchAppPrefs } = await import("./appPrefs.ts");
patchAppPrefs({ inboxSortMode: "gmail" });

const conversation: Conversation = {
  id: "t1",
  accountID: "me@example.com",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: "Hello",
  participantEmails: ["sam@example.com"],
  lastMessageAt: new Date().toISOString(),
  unread: true,
  localTitle: null,
  pinnedAt: null,
};

function message(id: string): Message {
  return {
    id,
    conversationID: "t1",
    from: "sam@example.com",
    sentAt: new Date().toISOString(),
    body: `body ${id}`,
    recipientEmails: ["me@example.com"],
    attachments: [],
    gmailMessageID: `g-${id}`,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a fresh message banners even though known ids update synchronously", async () => {
  resetMailNotifications();
  shown.length = 0;
  ingestMailSnapshot({
    signedIn: true,
    accountEmail: "me@example.com",
    people: {},
    conversations: [conversation],
    messages: { t1: [message("m1")] },
  });
  await settle();
  assert.equal(shown.length, 0, "priming snapshot does not banner");

  ingestMailDelta({
    accountEmail: "me@example.com",
    people: {},
    conversations: [conversation],
    messages: { t1: [message("m1"), message("m2")] },
  });
  await settle();
  assert.equal(shown.length, 1);
  assert.match(shown[0]!.body, /body m2/);

  // Same delta again: nothing fresh, no second banner.
  ingestMailDelta({
    accountEmail: "me@example.com",
    people: {},
    conversations: [conversation],
    messages: { t1: [message("m1"), message("m2")] },
  });
  await settle();
  assert.equal(shown.length, 1);

  // Account switch re-primes instead of bannering the other account's mail.
  ingestMailDelta({
    accountEmail: "other@example.com",
    people: {},
    conversations: [conversation],
    messages: { t1: [message("m3")] },
  });
  await settle();
  assert.equal(shown.length, 1);
});
