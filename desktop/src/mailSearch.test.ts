import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation, Message } from "./types";

const store = new Map<string, string>();
try {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  });
} catch {
  // Another suite already installed a localStorage mock.
}

const {
  activeMailToken,
  includeInSearch,
  mailMatches,
  mailOperatorSuggestions,
  readRecentSearches,
  rememberRecentSearch,
  replaceActiveToken,
  tokenizeMailQuery,
} = await import("./mailSearch.ts");

const maya = {
  name: "Maya Chen",
  email: "maya@northline.co",
  initials: "MC",
  color: "blue" as const,
};

const conversation: Conversation = {
  id: "1",
  accountID: "a",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: "Q4 offsite",
  participantEmails: ["maya@northline.co", "ryan@z8l.app"],
  lastMessageAt: "2026-10-20T00:00:00.000Z",
  unread: true,
  localTitle: null,
  pinnedAt: "2026-10-20T00:00:00.000Z",
  userLabelIDs: ["local-work"],
};

const messages: Message[] = [
  {
    id: "m",
    conversationID: "1",
    from: "maya@northline.co",
    sentAt: "2026-10-20T00:00:00.000Z",
    body: "Lodge photo for the invite.",
    recipientEmails: ["ryan@z8l.app"],
    attachments: [{ id: "f", filename: "lodge.jpg", byteCount: 10, kind: "image" }],
  },
];

const scope = {
  people: { "maya@northline.co": maya },
  labels: [{ id: "local-work", name: "Work", type: "user" }],
  selfEmails: ["ryan@z8l.app"],
  snoozed: false,
};

test("operators tokenize and the active token ignores a trailing space", () => {
  assert.deepEqual(tokenizeMailQuery("from:maya label:Work"), [
    { kind: "op", op: "from", value: "maya" },
    { kind: "op", op: "label", value: "Work" },
  ]);
  assert.equal(activeMailToken("invoice from:"), "from:");
  assert.equal(activeMailToken("invoice "), "");
  assert.equal(replaceActiveToken("invoice from:ma", "from:maya@northline.co "), "invoice from:maya@northline.co ");
  assert.equal(replaceActiveToken("from", "from:"), "from:");
});

test("operator suggestions are selectable completions", () => {
  const names = mailOperatorSuggestions("fr", { people: [maya], labels: ["Work"], self: null }).map((item) => item.insert);
  assert.deepEqual(names, ["from:"]);

  const people = mailOperatorSuggestions("from:", {
    people: [maya],
    labels: [],
    self: { name: "Ryan", email: "ryan@z8l.app" },
  });
  assert.equal(people[0]?.title, "Me");
  assert.equal(people.some((item) => item.title === "Maya Chen" && item.insert === "from:maya@northline.co "), true);

  const labels = mailOperatorSuggestions("label:w", { people: [], labels: ["Work", "Invoices"], self: null });
  assert.deepEqual(labels.map((item) => item.insert), ["label:Work "]);

  const has = mailOperatorSuggestions("has:", { people: [], labels: [], self: null });
  assert.equal(has[0]?.insert, "has:attachment ");
  assert.equal(mailOperatorSuggestions("", { people: [maya], labels: ["Work"], self: null }).length, 0);
  assert.equal(mailOperatorSuggestions("ship", { people: [], labels: [], self: null }).length, 0);
});

test("mail queries honor operators and free text together", () => {
  assert.ok(mailMatches(conversation, messages, scope, "offsite"));
  assert.ok(mailMatches(conversation, messages, scope, "from:maya"));
  assert.ok(mailMatches(conversation, messages, scope, "from:maya@northline.co"));
  assert.ok(mailMatches(conversation, messages, scope, "to:ryan"));
  assert.ok(mailMatches(conversation, messages, scope, "to:me"));
  assert.equal(mailMatches(conversation, messages, scope, "from:me"), null);
  assert.ok(mailMatches(conversation, messages, scope, "label:work"));
  assert.ok(mailMatches(conversation, messages, scope, "has:attachment"));
  assert.ok(mailMatches(conversation, messages, scope, "is:unread"));
  assert.ok(mailMatches(conversation, messages, scope, "is:pinned"));
  assert.equal(mailMatches(conversation, messages, scope, "is:read"), null);
  assert.ok(mailMatches(conversation, messages, scope, "in:inbox"));
  assert.equal(mailMatches(conversation, messages, scope, "in:spam"), null);
  assert.equal(mailMatches(conversation, messages, scope, "from:"), null);
  assert.ok(mailMatches(conversation, messages, scope, "offsite from:"));
  assert.equal(mailMatches(conversation, messages, scope, "zzzz-no-match"), null);
  assert.equal(mailMatches({ ...conversation, mailbox: "archive" }, messages, scope, "in:snoozed"), null);
  assert.ok(mailMatches(conversation, messages, { ...scope, snoozed: true }, "in:sn"));
});

test("a Gmail hit stays listed when the local query language does not match it", () => {
  const remote = new Set(["thread-old"]);
  assert.equal(includeInSearch(null, "thread-old", remote)?.score, 0);
  assert.equal(includeInSearch(null, "thread-other", remote), null);
  assert.equal(includeInSearch(null, "thread-old", null), null);
  const local = mailMatches(conversation, messages, scope, "offsite");
  assert.equal(includeInSearch(local, conversation.id, remote), local);
});

test("recent searches stay newest-first and capped", () => {
  localStorage.removeItem("z8l.mailSearchRecent");
  rememberRecentSearch("from:maya");
  rememberRecentSearch("has:attachment");
  rememberRecentSearch("from:maya");
  assert.deepEqual(readRecentSearches(), ["from:maya", "has:attachment"]);
  for (let i = 0; i < 8; i++) rememberRecentSearch(`q${i}`);
  assert.equal(readRecentSearches().length, 5);
  assert.equal(readRecentSearches()[0], "q7");
});
