import assert from "node:assert/strict";
import test from "node:test";
import { mergeIncomingPeople } from "./peopleMerge.js";
import { applySentStamps } from "./recentRecipients.js";
import type { Person } from "./types.js";

function person(email: string, name: string, extra: Partial<Person> = {}): Person {
  return { name, email, initials: name.slice(0, 1), color: "gray", ...extra };
}

const SELF = new Set(["me@x.com"]);

test("sent mail stamps the recipient and a reply does not", () => {
  const applied = applySentStamps(
    {
      "ada@x.com": person("ada@x.com", "Ada"),
      "bea@x.com": person("bea@x.com", "Bea"),
    },
    [
      { from: "me@x.com", sentAt: "2026-03-01T00:00:00.000Z", recipientEmails: ["ada@x.com", "me@x.com"] },
      { from: "ada@x.com", sentAt: "2026-04-01T00:00:00.000Z", recipientEmails: ["me@x.com"] },
      { from: "me@x.com", sentAt: "2026-02-01T00:00:00.000Z", recipientEmails: ["ada@x.com", "bea@x.com"] },
    ],
    SELF,
  );
  assert.equal(applied.people["ada@x.com"]?.lastEmailedAt, "2026-03-01T00:00:00.000Z");
  assert.equal(applied.people["bea@x.com"]?.lastEmailedAt, "2026-02-01T00:00:00.000Z");
  assert.equal(applied.changed, true);
});

test("a later cached send wins over an older sync", () => {
  const merged = mergeIncomingPeople(
    { "ada@x.com": person("ada@x.com", "Ada", { lastEmailedAt: "2026-05-01T00:00:00.000Z" }) },
    [person("ada@x.com", "Ada Lovelace", { nameSource: "header", lastEmailedAt: "2026-01-01T00:00:00.000Z" })],
  );
  assert.equal(merged["ada@x.com"]?.lastEmailedAt, "2026-05-01T00:00:00.000Z");
  assert.equal(merged["ada@x.com"]?.name, "Ada Lovelace");
});
