import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  threadStartCopy,
  threadStartGroupTitle,
  threadStartHistory,
  threadStartLastOn,
  threadStartMeta,
  threadStartOtherEmails,
} from "./threadStart.ts";
import type { Conversation, Person } from "./types.ts";

const self = new Set(["me@z8l.email"]);

function person(partial: Partial<Person> & Pick<Person, "name" | "email">): Person {
  return {
    initials: "RR",
    color: "purple",
    ...partial,
  };
}

function conversation(
  partial: Partial<Conversation> & Pick<Conversation, "id" | "participantEmails">,
): Conversation {
  return {
    accountID: "a",
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Hi",
    lastMessageAt: "2026-12-12T12:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    ...partial,
  };
}

test("other emails drop self, blanks, and repeats", () => {
  assert.deepEqual(
    threadStartOtherEmails(["Me@z8l.email", "rowen@rowenruby.com", "rowen@rowenruby.com", ""], self),
    ["rowen@rowenruby.com"],
  );
});

test("solo history counts other threads with that person and keeps the latest date", () => {
  const current = conversation({ id: "now", participantEmails: ["me@z8l.email", "rowen@rowenruby.com"] });
  const history = threadStartHistory(
    current,
    [
      current,
      conversation({
        id: "old",
        participantEmails: ["rowen@rowenruby.com", "me@z8l.email"],
        lastMessageAt: "2026-11-02T12:00:00.000Z",
      }),
      conversation({
        id: "later",
        participantEmails: ["dean@example.com", "rowen@rowenruby.com"],
        lastMessageAt: "2026-12-12T18:00:00.000Z",
        mailbox: "archive",
      }),
      conversation({
        id: "trash",
        participantEmails: ["rowen@rowenruby.com"],
        mailbox: "trash",
      }),
      conversation({
        id: "forward",
        participantEmails: ["rowen@rowenruby.com"],
        forwardParentID: "now",
      }),
    ],
    self,
  );
  assert.equal(history.earlierCount, 2);
  assert.equal(history.lastAt, "2026-12-12T18:00:00.000Z");
});

test("group history needs the same set of other people", () => {
  const current = conversation({
    id: "now",
    participantEmails: ["me@z8l.email", "rowen@rowenruby.com", "dean@example.com"],
  });
  const history = threadStartHistory(
    current,
    [
      current,
      conversation({
        id: "same",
        participantEmails: ["dean@example.com", "rowen@rowenruby.com", "me@z8l.email"],
        lastMessageAt: "2026-12-01T12:00:00.000Z",
      }),
      conversation({
        id: "solo",
        participantEmails: ["rowen@rowenruby.com"],
      }),
    ],
    self,
  );
  assert.equal(history.earlierCount, 1);
});

test("copy matches the three header states", () => {
  const rowen = person({
    name: "Rowen Ruby",
    email: "rowen@rowenruby.com",
    title: "Field Technician",
    company: "Independent",
  });
  const first = threadStartCopy([rowen], { earlierCount: 0, lastAt: null });
  assert.equal(first?.historyLead, "First email from Rowen");
  assert.equal(first?.meta, "rowenruby.com · Field Technician · Independent");
  assert.equal(first?.historyLink, false);

  const returning = threadStartCopy(
    [rowen],
    { earlierCount: 4, lastAt: "2026-12-12T12:00:00.000Z" },
    new Date("2026-12-28T12:00:00.000Z"),
  );
  assert.equal(returning?.historyLead, "4 earlier threads");
  assert.equal(returning?.historyLink, true);
  assert.equal(returning?.lastOn, "Dec 12");

  const group = threadStartCopy(
    [
      rowen,
      person({ name: "Dean Smith", email: "dean@example.com" }),
      person({ name: "Liv", email: "liv@example.com" }),
      person({ name: "Ada", email: "ada@example.com" }),
      person({ name: "Max", email: "max@example.com" }),
    ],
    { earlierCount: 2, lastAt: "2026-12-12T12:00:00.000Z" },
    new Date("2026-12-28T12:00:00.000Z"),
  );
  assert.equal(group?.title, "Rowen Ruby, Dean Smith, +3");
  assert.equal(group?.historyLead, "You've emailed this group 2 times");
  assert.equal(group?.lastOn, "Dec 12");
});

test("a public mailbox shows the address when there is no company host", () => {
  assert.equal(
    threadStartMeta(person({ name: "Pat", email: "pat@gmail.com" })),
    "pat@gmail.com",
  );
});

test("group title keeps one or two names in full", () => {
  assert.equal(threadStartGroupTitle([{ name: "Rowen Ruby" }]), "Rowen Ruby");
  assert.equal(threadStartGroupTitle([{ name: "Rowen Ruby" }, { name: "Dean Smith" }]), "Rowen Ruby, Dean Smith");
});

test("last-on adds the year when the date is not this year", () => {
  assert.equal(threadStartLastOn("2025-12-12T12:00:00.000Z", new Date("2026-12-28T12:00:00.000Z")), "Dec 12, 2025");
});

test("the start header sits above the short-thread spacer", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.css"), "utf8");
  assert.match(css, /\.thread-scroll-inner:has\(>\s*\.thread-start\)::before/);
  assert.match(css, /\.thread-scroll-inner:has\(\.thread-split-above > \.thread-start\)::before/);
  assert.match(css, /\.thread-split-above:has\(>\s*\.thread-start\)/);
  assert.match(css, /\.thread-start-fill\s*\{/);
  assert.match(css, /\.thread-start-stack\s*\{[^}]*isolation:\s*isolate/);
});
