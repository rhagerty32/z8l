import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation, Message, Nav } from "./types.ts";

const storage = new Map<string, string>();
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
      addEventListener: () => {},
    },
  });
} catch {
  // Another suite already installed mocks.
}

const { listedConversations, unreadCount } = await import("./store.ts");
const { setSnoozeUntil, clearSnoozeUntil } = await import("./snooze.ts");

let seq = 0;
function convo(extra: Partial<Conversation> = {}): Conversation {
  seq += 1;
  return {
    id: `c${seq}`,
    accountID: "me@example.com",
    mailbox: "inbox",
    inboxTab: "primary",
    subject: `Thread ${seq}`,
    participantEmails: ["sam@example.com"],
    lastMessageAt: new Date(Date.now() - seq * 60_000).toISOString(),
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: `g${seq}`,
    userLabelIDs: [],
    ...extra,
  };
}

function listed(
  conversations: Conversation[],
  nav: Nav,
  listPrefixes: Record<string, string[]> = {},
  messages: Record<string, Message[]> = {},
  search = "",
) {
  return listedConversations({
    conversations,
    messages,
    account: { email: "me@example.com", displayName: "Me", color: "blue" },
    google: null,
    people: {},
    gmailLabels: [],
    nav,
    search,
    remoteSearch: null,
    listPrefixes,
  } as never).map((c) => c.id);
}

test("forward child stands alone where its parent is not listed", () => {
  const parent = convo({ mailbox: "archive", inboxTab: null });
  const child = convo({
    forwardParentID: parent.id,
    forwardSourceIDs: ["m1"],
    unread: true,
  });
  const all = [parent, child];
  assert.deepEqual(listed(all, { kind: "tab", tab: "primary" }), [child.id]);
  assert.deepEqual(listed(all, { kind: "unread" }), [child.id]);
  // Archive leaves All Mail, so the child stands alone there too.
  assert.deepEqual(listed(all, { kind: "all" }), [child.id]);
  // Search finds the child on its own; with the parent also matching it nests.
  assert.deepEqual(listed(all, { kind: "all" }, {}, {}, child.subject), [child.id]);
  // Parent back in the inbox: child nests instead of duplicating.
  const parentInbox = { ...parent, mailbox: "inbox" as const, inboxTab: "primary" as const };
  assert.deepEqual(listed([parentInbox, child], { kind: "tab", tab: "primary" }), [parent.id]);
});

test("Primary holds unlabeled/categories-off inbox mail gated on the inbox page", () => {
  const unlabeled = convo({ inboxTab: null });
  const promo = convo({ inboxTab: "promotions" });
  const prefixes = {
    "box:inbox": [unlabeled.gmailThreadID!, promo.gmailThreadID!],
    "box:tab:primary": [],
    "box:tab:promotions": [promo.gmailThreadID!],
  };
  assert.deepEqual(listed([unlabeled, promo], { kind: "tab", tab: "primary" }, prefixes), [unlabeled.id]);
  assert.deepEqual(listed([unlabeled, promo], { kind: "tab", tab: "promotions" }, prefixes), [promo.id]);
});

test("a sent reply re-tabbing a Promotions thread does not hide it from every tab", () => {
  const thread = convo({ inboxTab: "primary" });
  const prefixes = {
    "box:inbox": [thread.gmailThreadID!],
    "box:tab:primary": [],
    "box:tab:promotions": [thread.gmailThreadID!],
  };
  assert.deepEqual(listed([thread], { kind: "tab", tab: "promotions" }, prefixes), [thread.id]);
  assert.deepEqual(listed([thread], { kind: "tab", tab: "primary" }, prefixes), [thread.id]);
});

test("first prefix establishment evicts non-members from a small label list", () => {
  const member = convo({ userLabelIDs: ["Label_work"] });
  const stale = convo({ userLabelIDs: ["Label_work"] });
  const nav: Nav = { kind: "label", id: "Label_work" };
  // No prefix yet: admit everything cached.
  assert.equal(listed([member, stale], nav, {}).length, 2);
  // Prefix establishes naming only one: the other must leave the list.
  assert.deepEqual(listed([member, stale], nav, { "label:Label_work": [member.gmailThreadID!] }), [member.id]);
});

test("archive leaves All Mail the same way trash does", () => {
  const inbox = convo({ mailbox: "inbox" });
  const sent = convo({ mailbox: "sent", inboxTab: null });
  const drafts = convo({ mailbox: "drafts", inboxTab: null });
  const archived = convo({ mailbox: "archive", inboxTab: null });
  const trashed = convo({ mailbox: "trash", inboxTab: null });
  const spam = convo({ mailbox: "spam", inboxTab: null });
  const all = [inbox, sent, drafts, archived, trashed, spam];
  assert.deepEqual(listed(all, { kind: "all" }).sort(), [inbox.id, sent.id, drafts.id].sort());
  assert.deepEqual(listed(all, { kind: "mailbox", mailbox: "archive" }), [archived.id]);
});

test("snoozed mail leaves inbox lists but stays in All Mail and labels; badge subtracts it", () => {
  const thread = convo({ unread: true, userLabelIDs: ["Label_work"] });
  setSnoozeUntil(thread.id, new Date(Date.now() + 60 * 60_000));
  try {
    assert.deepEqual(listed([thread], { kind: "tab", tab: "primary" }), []);
    assert.deepEqual(listed([thread], { kind: "unread" }), []);
    assert.deepEqual(listed([thread], { kind: "snoozed" }), [thread.id]);
    assert.deepEqual(listed([thread], { kind: "all" }), [thread.id]);
    assert.deepEqual(listed([thread], { kind: "label", id: "Label_work" }), [thread.id]);
    const count = unreadCount(
      {
        conversations: [thread],
        messages: {},
        account: { email: "me@example.com", displayName: "Me", color: "blue" },
        google: null,
        labelCounts: {
          INBOX: { threadsUnread: 1, threadsTotal: 1 },
          CATEGORY_PERSONAL: { threadsUnread: 1, threadsTotal: 1 },
          CATEGORY_SOCIAL: { threadsUnread: 0, threadsTotal: 0 },
          CATEGORY_PROMOTIONS: { threadsUnread: 0, threadsTotal: 0 },
          CATEGORY_UPDATES: { threadsUnread: 0, threadsTotal: 0 },
          CATEGORY_FORUMS: { threadsUnread: 0, threadsTotal: 0 },
        },
      } as never,
      { kind: "tab", tab: "primary" },
    );
    assert.equal(count, 0);
  } finally {
    clearSnoozeUntil(thread.id);
  }
});

test("draft autosave does not pin a thread to the top of the list", () => {
  const older = convo({ lastMessageAt: "2026-01-01T12:00:00.000Z" });
  const newer = convo({ lastMessageAt: "2026-01-02T12:00:00.000Z" });
  const draft: Message = {
    id: "draft1",
    conversationID: older.id,
    from: "me@example.com",
    sentAt: "2026-01-03T12:00:00.000Z",
    body: "typing…",
    recipientEmails: ["sam@example.com"],
    attachments: [],
    isDraft: true,
  };
  const real: Message = { ...draft, id: "real1", isDraft: false, sentAt: older.lastMessageAt };
  const ids = listed(
    [{ ...older, lastMessageAt: draft.sentAt }, newer],
    { kind: "tab", tab: "primary" },
    {},
    { [older.id]: [real, draft] },
  );
  assert.deepEqual(ids, [newer.id, older.id]);
});
