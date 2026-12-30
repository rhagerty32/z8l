import assert from "node:assert/strict";
import test from "node:test";
import {
  bubbleName,
  givenNameFrom,
  initialsFrom,
  isOwnMessage,
  looksSharedAddress,
  naturalOrder,
  replyToTarget,
  selfEmailSet,
} from "./person.ts";
import type { Person } from "./types";

const person = (name: string, extra: Partial<Person> = {}): Person => ({
  name,
  email: "p@x.com",
  initials: initialsFrom(name),
  color: "gray",
  ...extra,
});

// B4
test("Last, First names greet by the first name", () => {
  assert.equal(givenNameFrom("Doe, Jane"), "Jane");
  assert.equal(givenNameFrom("Hagerty, Ryan (Spot)"), "Ryan");
  assert.equal(givenNameFrom("Lee, Amy Beth"), "Amy");
});

test("titles, quotes and credentials do not become the first name", () => {
  assert.equal(givenNameFrom("Dr. Amy Lee"), "Amy");
  assert.equal(givenNameFrom("'Jane Doe'"), "Jane");
  assert.equal(givenNameFrom("Jane Smith, MD"), "Jane");
  assert.equal(givenNameFrom("Jane Doe"), "Jane");
  assert.equal(givenNameFrom("jane.doe"), "jane.doe");
  assert.equal(givenNameFrom("Mr. Ben Cole"), "Ben");
});

test("initials ignore quotes and read Last, First", () => {
  assert.equal(initialsFrom("'Jane Doe'"), "JD");
  assert.equal(initialsFrom("Doe, Jane"), "JD");
  assert.equal(initialsFrom("Dr. Amy Lee"), "AL");
  assert.equal(initialsFrom("Jane Doe"), "JD");
  assert.equal(initialsFrom("jane"), "J");
});

test("only a plain two-part comma name is flipped", () => {
  assert.equal(naturalOrder("Doe, Jane"), "Jane Doe");
  assert.equal(naturalOrder("Jane Smith, CPA"), "Jane Smith, CPA");
  assert.equal(naturalOrder("Acme, Inc, Sales"), "Acme, Inc, Sales");
});

// B1
test("a shared sender shows the name from the message itself", () => {
  const list = person("Alice Ng", { email: "eng@googlegroups.com", seenNames: ["Alice Ng", "Bob Ray"] });
  assert.equal(bubbleName({ from: list.email, fromName: "Bob Ray" }, list), "Bob Ray");
  assert.equal(bubbleName({ from: list.email, fromName: "Alice Ng" }, list), "Alice Ng");
});

test("a message flagged shared uses its own name even with one name seen", () => {
  const p = person("Carol Diaz (Linear)", { email: "notifications@linear.app" });
  assert.equal(bubbleName({ from: p.email, fromName: "Dan Wu (Linear)", fromShared: true }, p), "Dan Wu (Linear)");
});

test("an ordinary sender shows the address book name, and a manual rename always wins", () => {
  const p = person("Jennifer Park");
  assert.equal(bubbleName({ from: p.email, fromName: "Jen P" }, p), "Jennifer Park");
  const locked = person("Jenny", { nameLocked: true, seenNames: ["A", "B"] });
  assert.equal(bubbleName({ from: locked.email, fromName: "Other", fromShared: true }, locked), "Jenny");
});

test("older messages without a header name fall back to the person", () => {
  assert.equal(bubbleName({ from: "p@x.com" }, person("Jen")), "Jen");
  assert.equal(bubbleName({ from: "p@x.com" }, undefined), "p@x.com");
});

test("a message with no sender address is labelled by its own name", () => {
  assert.equal(bubbleName({ from: "unknown:abc", fromName: "MAILER-DAEMON" }, undefined), "MAILER-DAEMON");
});

test("a no-reply webinar host uses this message's From name, not a sticky contact", () => {
  assert.equal(looksSharedAddress("no-reply@zoom.us"), true);
  assert.equal(looksSharedAddress("notifications@linear.app"), true);
  assert.equal(looksSharedAddress("jen@acme.com"), false);
  const zoom = person("ClickHouse Learning Team", {
    email: "no-reply@zoom.us",
    seenNames: ["ClickHouse Learning Team"],
  });
  assert.equal(
    bubbleName({ from: zoom.email, fromName: "HubSpot Academy Onboarding" }, zoom),
    "HubSpot Academy Onboarding",
  );
  assert.equal(
    bubbleName({ from: zoom.email, fromName: "ClickHouse Learning Team" }, zoom),
    "ClickHouse Learning Team",
  );
});

// B7
test("send-as aliases and SENT-labelled mail are all me", () => {
  const self = selfEmailSet({ email: "Ryan@Spot.app", selfEmails: ["ryan@personal.com"] }, "ryan@google.com");
  assert.deepEqual([...self].sort(), ["ryan@google.com", "ryan@personal.com", "ryan@spot.app"]);
  assert.equal(isOwnMessage({ from: "RYAN@personal.com" }, self), true);
  assert.equal(isOwnMessage({ from: "someone@else.com", fromSelf: true }, self), true);
  assert.equal(isOwnMessage({ from: "someone@else.com" }, self), false);
  assert.equal(selfEmailSet(null).size, 0);
});

// B8
test("Reply goes to Reply-To, except on my own mail or when Reply-To points back at me", () => {
  const self = selfEmailSet({ email: "me@spot.app" });
  assert.equal(replyToTarget({ from: "noreply@v.com", replyTo: ["support@v.com"] }, self), "support@v.com");
  assert.equal(replyToTarget({ from: "noreply@v.com", replyTo: ["me@spot.app"] }, self), undefined);
  assert.equal(replyToTarget({ from: "me@spot.app", replyTo: ["support@v.com"] }, self), undefined);
  assert.equal(replyToTarget({ from: "a@v.com" }, self), undefined);
});
