import assert from "node:assert/strict";
import test from "node:test";
import { rankedPeople } from "./recipientRank.ts";
import type { Person } from "./types.ts";

function person(email: string, name: string, lastEmailedAt?: string): Person {
  return { name, email, initials: name.slice(0, 1), color: "gray", ...(lastEmailedAt ? { lastEmailedAt } : {}) };
}

test("an empty To query lists people you emailed recently first", () => {
  const people = [
    person("amy@x.com", "Amy", "2026-01-01T00:00:00.000Z"),
    person("bea@x.com", "Bea"),
    person("cam@x.com", "Cam", "2026-06-01T00:00:00.000Z"),
  ];
  assert.deepEqual(
    rankedPeople("", people, new Set()).map((item) => item.email),
    ["cam@x.com", "amy@x.com", "bea@x.com"],
  );
});

test("the same name match keeps the person you emailed more recently", () => {
  const people = [
    person("ada@x.com", "Ada West", "2026-01-01T00:00:00.000Z"),
    person("ada.old@x.com", "Ada East", "2026-08-01T00:00:00.000Z"),
  ];
  assert.deepEqual(
    rankedPeople("ada", people, new Set()).map((item) => item.email),
    ["ada.old@x.com", "ada@x.com"],
  );
});

test("an exact address still beats a looser recent match", () => {
  const people = [
    person("ann@x.com", "Ann", "2026-08-01T00:00:00.000Z"),
    person("a@x.com", "Pat", "2026-01-01T00:00:00.000Z"),
  ];
  assert.equal(rankedPeople("a@x.com", people, new Set())[0]?.email, "a@x.com");
});
