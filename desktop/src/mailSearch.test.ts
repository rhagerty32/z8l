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
  emailCompletion,
  emailGhostSuffix,
  mailOperatorSuggestions,
  readRecentSearches,
  rememberRecentSearch,
  replaceActiveToken,
  tokenizeMailQuery,
  uuidSearchConversationIDs,
  uuidSearchQuery,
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
  lastMessageAt: "2026-10-20T12:00:00.000Z",
  unread: true,
  localTitle: null,
  pinnedAt: "2026-10-20T12:00:00.000Z",
  userLabelIDs: ["local-work"],
};

const messages: Message[] = [
  {
    id: "m",
    conversationID: "1",
    from: "maya@northline.co",
    sentAt: "2026-10-20T12:00:00.000Z",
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

  const anywhere = mailOperatorSuggestions("in:any", { people: [], labels: [], self: null });
  assert.equal(anywhere.some((item) => item.insert === "in:anywhere "), true);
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
  assert.ok(mailMatches(conversation, messages, scope, "in:anywhere"));
  assert.ok(mailMatches({ ...conversation, mailbox: "trash" }, messages, scope, "offsite"));
  assert.ok(mailMatches({ ...conversation, mailbox: "trash" }, messages, scope, "in:trash"));
  assert.ok(mailMatches({ ...conversation, mailbox: "trash" }, messages, scope, "in:anywhere"));
  assert.equal(mailMatches({ ...conversation, mailbox: "trash" }, messages, scope, "in:inbox"), null);
  assert.ok(mailMatches({ ...conversation, mailbox: "spam" }, messages, scope, "in:anywhere"));
  assert.equal(mailMatches({ ...conversation, mailbox: "spam" }, messages, scope, "in:trash"), null);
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

test("type: and filename: are operators with their own suggestions", () => {
  const input = { people: [], labels: [], self: null };
  assert.deepEqual(tokenizeMailQuery("invoice type:pdf filename:lease"), [
    { kind: "text", value: "invoice" },
    { kind: "op", op: "type", value: "pdf" },
    { kind: "op", op: "filename", value: "lease" },
  ]);
  assert.deepEqual(mailOperatorSuggestions("ty", input).map((item) => item.insert), ["type:"]);
  assert.deepEqual(mailOperatorSuggestions("filen", input).map((item) => item.insert), ["filename:"]);
  assert.equal(mailOperatorSuggestions("type:", input)[0]?.icon, "paperclip");
  assert.deepEqual(
    mailOperatorSuggestions("type:", input).map((item) => [item.title, item.subtitle, item.insert]),
    [
      ["pdf", "PDF files", "type:pdf "],
      ["image", "JPG, PNG, HEIC, GIF", "type:image "],
      ["doc", "Word, Pages, Google Docs, TXT", "type:doc "],
      ["sheet", "Excel, Numbers, CSV", "type:sheet "],
    ],
  );
  assert.deepEqual(mailOperatorSuggestions("type:s", input).map((item) => item.title), ["sheet"]);
  // A finished type needs no suggestion: the Files section already shows the result.
  assert.deepEqual(mailOperatorSuggestions("invoice type:pdf", input), []);
  assert.deepEqual(mailOperatorSuggestions("filename:lease", input), []);
});

test("a typed prefix completes the rest of the email", () => {
  assert.equal(emailGhostSuffix("vivian", "vivianyan@milesight.com"), "yan@milesight.com");
  assert.equal(emailGhostSuffix("Vivian", "vivianyan@milesight.com"), "yan@milesight.com");
  assert.equal(emailGhostSuffix("vivian ", "vivianyan@milesight.com"), null);
  assert.equal(emailGhostSuffix("yan", "vivianyan@milesight.com"), null);
  assert.equal(emailGhostSuffix("vivianyan@milesight.com", "vivianyan@milesight.com"), null);
  assert.equal(emailGhostSuffix("", "vivianyan@milesight.com"), null);
});

test("search completes one address and Tab runs from: or to:", () => {
  const people = [
    { name: "Vivian Yan", email: "vivianyan@milesight.com" },
    { name: "Vivian Cole", email: "vivian.cole@example.com" },
    { name: "Sam", email: "sam@example.com" },
  ];
  const hit = emailCompletion("vivian", people);
  assert.equal(hit?.email, "vivian.cole@example.com");
  assert.equal(hit?.suffix, ".cole@example.com");
  assert.equal(hit?.apply, "from:vivian.cole@example.com");
  assert.equal(emailCompletion("from:vivianyan", people)?.apply, "from:vivianyan@milesight.com");
  assert.equal(emailCompletion("to:sam", people)?.apply, "to:sam@example.com");
  assert.equal(emailCompletion("vivian budget", people), null);
  assert.equal(emailCompletion("label:vivian", people), null);
  assert.equal(emailCompletion("sam@", people)?.suffix, "example.com");
});

test("⌘↵ filters the thread list by the files a thread holds", () => {
  assert.ok(mailMatches(conversation, messages, scope, "type:image"));
  assert.ok(mailMatches(conversation, messages, scope, "type:image maya"));
  assert.equal(mailMatches(conversation, messages, scope, "type:pdf"), null);
  assert.equal(mailMatches(conversation, messages, scope, "type:zzz"), null);
  assert.ok(mailMatches(conversation, messages, scope, "filename:lodge"));
  assert.ok(mailMatches(conversation, messages, scope, "filename:LODGE.jpg"));
  assert.equal(mailMatches(conversation, messages, scope, "filename:lease"), null);
});

test("a UUID query exact-matches conversation and message ids, case-insensitively", () => {
  const thread = { ...conversation, id: "497bc39c-789e-5068-8a0c-a71bfb94eff7" };
  const msgs = messages.map((message, index) =>
    index === 0 ? { ...message, id: "11111111-2222-4333-8444-555555555555" } : message,
  );
  assert.equal(uuidSearchQuery(" 497BC39C-789E-5068-8A0C-A71BFB94EFF7 "), "497bc39c-789e-5068-8a0c-a71bfb94eff7");
  assert.equal(uuidSearchQuery("497bc39c"), null);
  assert.equal(uuidSearchQuery("offsite 497bc39c-789e-5068-8a0c-a71bfb94eff7"), null);
  assert.equal(uuidSearchQuery("from:maya"), null);

  assert.ok(mailMatches(thread, msgs, scope, "497bc39c-789e-5068-8a0c-a71bfb94eff7"));
  assert.ok(mailMatches(thread, msgs, scope, "497BC39C-789E-5068-8A0C-A71BFB94EFF7"));
  assert.ok(mailMatches(thread, msgs, scope, "11111111-2222-4333-8444-555555555555"));
  assert.equal(mailMatches(thread, msgs, scope, "99999999-8888-4777-8666-555555555555"), null);
  // Normal text search is untouched by the UUID path.
  assert.ok(mailMatches(thread, msgs, scope, "offsite"));

  assert.deepEqual(
    uuidSearchConversationIDs([thread], { [thread.id]: msgs }, "497bc39c-789e-5068-8a0c-a71bfb94eff7"),
    [thread.id],
  );
  assert.deepEqual(
    uuidSearchConversationIDs([thread], { [thread.id]: msgs }, "11111111-2222-4333-8444-555555555555"),
    [thread.id],
  );
  assert.deepEqual(uuidSearchConversationIDs([thread], { [thread.id]: msgs }, "offsite"), []);
});

test("negated operators and text actually exclude", () => {
  assert.deepEqual(tokenizeMailQuery("-from:maya"), [
    { kind: "op", op: "from", value: "maya", negated: true },
  ]);
  assert.ok(mailMatches(conversation, messages, scope, "-from:someoneelse"));
  assert.equal(mailMatches(conversation, messages, scope, "-from:maya"), null);
  assert.equal(mailMatches(conversation, messages, scope, "offsite -lodge"), null);
  assert.ok(mailMatches(conversation, messages, scope, "offsite -zebra"));
});

test("before/after/older_than/newer_than compare the thread date", () => {
  assert.ok(mailMatches(conversation, messages, scope, "before:2026/10/21"));
  assert.equal(mailMatches(conversation, messages, scope, "before:2026/10/20"), null);
  assert.ok(mailMatches(conversation, messages, scope, "after:2026-10-20"));
  assert.equal(mailMatches(conversation, messages, scope, "after:2026/10/21"), null);
  assert.ok(mailMatches(conversation, messages, scope, "older_than:1d"));
  assert.equal(mailMatches(conversation, messages, scope, "newer_than:1d"), null);
});

test("cc/bcc, size, and is:starred", () => {
  const ccMessages: Message[] = [
    { ...messages[0]!, ccEmails: ["ops@northline.co"], bccEmails: ["audit@northline.co"] },
  ];
  assert.ok(mailMatches(conversation, ccMessages, scope, "cc:ops"));
  assert.ok(mailMatches(conversation, ccMessages, scope, "bcc:audit"));
  assert.equal(mailMatches(conversation, ccMessages, scope, "cc:maya"), null);
  const big: Message[] = [
    { ...messages[0]!, attachments: [{ id: "f", filename: "big.zip", byteCount: 12_000_000, kind: "file" }] },
  ];
  assert.ok(mailMatches(conversation, big, scope, "larger:10M"));
  assert.equal(mailMatches(conversation, big, scope, "smaller:10M"), null);
  assert.ok(mailMatches({ ...conversation, starred: true }, messages, scope, "is:starred"));
  assert.equal(mailMatches(conversation, messages, scope, "is:starred"), null);
});

test("list, category, deliveredto, rfc822msgid, has:drive and is:important tokenize and match", () => {
  const input = { people: [], labels: [], self: null };
  assert.deepEqual(tokenizeMailQuery("list:clients category:social deliveredto:alias rfc822msgid:abc"), [
    { kind: "op", op: "list", value: "clients" },
    { kind: "op", op: "category", value: "social" },
    { kind: "op", op: "deliveredto", value: "alias" },
    { kind: "op", op: "rfc822msgid", value: "abc" },
  ]);
  assert.deepEqual(mailOperatorSuggestions("li", input).map((item) => item.insert), ["list:"]);
  assert.deepEqual(mailOperatorSuggestions("cat", input).map((item) => item.insert), ["category:"]);
  assert.deepEqual(mailOperatorSuggestions("deliv", input).map((item) => item.insert), ["deliveredto:"]);
  assert.deepEqual(mailOperatorSuggestions("rfc", input).map((item) => item.insert), ["rfc822msgid:"]);
  assert.deepEqual(mailOperatorSuggestions("list:", input), []);
  assert.deepEqual(mailOperatorSuggestions("deliveredto:", input), []);
  assert.deepEqual(mailOperatorSuggestions("rfc822msgid:", input), []);
  assert.equal(mailOperatorSuggestions("has:", input).some((item) => item.insert === "has:drive "), true);
  assert.equal(mailOperatorSuggestions("has:you", input)[0]?.insert, "has:youtube ");
  assert.equal(mailOperatorSuggestions("category:", input).some((item) => item.insert === "category:promotions "), true);
  assert.equal(mailOperatorSuggestions("category:p", input).some((item) => item.insert === "category:primary "), true);
  assert.equal(mailOperatorSuggestions("is:", input).some((item) => item.insert === "is:important "), true);
  assert.equal(mailOperatorSuggestions("is:", input).some((item) => item.insert === "is:starred "), true);

  const listed: Message[] = [
    {
      ...messages[0]!,
      listId: "Clients <clients.example.com>",
      deliveredTo: "alias@example.com",
      rfcMessageID: "<abc123@mail.gmail.com>",
      htmlBody: '<a href="https://drive.google.com/file/d/1">file</a> https://docs.google.com/document/d/2 https://youtu.be/xyz',
    },
  ];
  assert.ok(mailMatches(conversation, listed, scope, "list:clients.example.com"));
  assert.equal(mailMatches(conversation, listed, scope, "list:other.example.com"), null);
  assert.ok(mailMatches(conversation, listed, scope, "category:primary"));
  assert.ok(mailMatches(conversation, listed, scope, "category:personal"));
  assert.equal(mailMatches({ ...conversation, inboxTab: "social" }, listed, scope, "category:primary"), null);
  assert.ok(mailMatches({ ...conversation, inboxTab: "social" }, listed, scope, "category:social"));
  assert.ok(mailMatches(conversation, listed, scope, "deliveredto:alias@example.com"));
  assert.equal(mailMatches(conversation, listed, scope, "deliveredto:other@example.com"), null);
  assert.ok(mailMatches(conversation, listed, scope, "rfc822msgid:abc123@mail.gmail.com"));
  assert.ok(mailMatches(conversation, listed, scope, "rfc822msgid:<abc123@mail.gmail.com>"));
  assert.equal(mailMatches(conversation, listed, scope, "rfc822msgid:other@mail.gmail.com"), null);
  assert.ok(mailMatches(conversation, listed, scope, "has:drive"));
  assert.ok(mailMatches(conversation, listed, scope, "has:document"));
  assert.ok(mailMatches(conversation, listed, scope, "has:youtube"));
  assert.equal(mailMatches(conversation, listed, scope, "has:spreadsheet"), null);
  assert.equal(mailMatches(conversation, listed, scope, "has:unknown"), null);
  assert.ok(mailMatches(conversation, listed, scope, "has:userlabels"));
  assert.equal(mailMatches(conversation, listed, scope, "has:nouserlabels"), null);
  assert.ok(mailMatches({ ...conversation, userLabelIDs: [] }, listed, scope, "has:nouserlabels"));
  assert.ok(mailMatches({ ...conversation, important: true }, listed, scope, "is:important"));
  assert.equal(mailMatches(conversation, listed, scope, "is:important"), null);
});

test("around N matches words within distance on subject and body", () => {
  const aroundMessages: Message[] = [{ ...messages[0]!, body: "please holiday vacation soon" }];
  assert.ok(mailMatches(conversation, aroundMessages, scope, "holiday around 5 vacation"));
  assert.ok(mailMatches({ ...conversation, subject: "holiday plans" }, [{ ...messages[0]!, body: "vacation next week" }], scope, "holiday around 5 vacation"));
  assert.equal(
    mailMatches(conversation, [{ ...messages[0]!, body: "holiday one two three four vacation" }], scope, "holiday around 3 vacation"),
    null,
  );
  assert.ok(mailMatches(conversation, [{ ...messages[0]!, body: "the happy holiday is near the new year party" }], scope, '"happy holiday" around 5 "new year"'));
});

test("category: only matches inbox threads; label: is a name, not a substring", () => {
  assert.equal(mailMatches({ ...conversation, mailbox: "archive", inboxTab: null }, messages, scope, "category:primary"), null);
  assert.equal(mailMatches({ ...conversation, mailbox: "trash", inboxTab: null }, messages, scope, "category:primary"), null);
  assert.ok(mailMatches(conversation, messages, scope, "label:Work"));
  assert.equal(mailMatches(conversation, messages, scope, "label:or"), null);
});

test("date and size operators are per message; invalid dates match nothing", () => {
  const old: Message = { ...messages[0]!, id: "old", sentAt: "2020-01-01T12:00:00.000Z" };
  assert.ok(mailMatches(conversation, [old, ...messages], scope, "before:2021/01/01"));
  assert.equal(mailMatches(conversation, messages, scope, "before:2026/02/31"), null);
  const small: Message = { ...messages[0]!, id: "small", body: "hi", attachments: [] };
  const big: Message = {
    ...messages[0]!,
    id: "big",
    attachments: [{ id: "f2", filename: "big.zip", byteCount: 12_000_000, kind: "file" }],
  };
  assert.ok(mailMatches(conversation, [small, big], scope, "smaller:1K"));
  assert.ok(mailMatches(conversation, [small, big], scope, "larger:10M"));
  // Two 6M messages are not one 12M message.
  const six = (id: string): Message => ({
    ...messages[0]!,
    id,
    attachments: [{ id, filename: "x.zip", byteCount: 6_000_000, kind: "file" }],
  });
  assert.equal(mailMatches(conversation, [six("a"), six("b")], scope, "larger:10M"), null);
});
