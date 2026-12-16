import assert from "node:assert/strict";
import test from "node:test";
import {
  applyContactOverride,
  applyContactOverrides,
  getContactOverrides,
  normalizeOverrides,
  setContactOverride,
} from "./contactOverrides.ts";
import { addDraftEntry, draftFromPerson, overrideFromDraft, removeDraftEntry } from "./contactEditDraft.ts";
import type { Person } from "./types.ts";

const jordan: Person = {
  name: "Jordan",
  email: "jordan@brightpath.example",
  initials: "J",
  color: "blue",
  title: "Project Manager",
  company: "Thanks,Jordan",
  phone: "(212) 555-0142",
  nameSource: "header",
};

test("an override replaces detected fields and updates initials", () => {
  const next = applyContactOverride(jordan, {
    name: "Jordan Park",
    company: "Brightpath",
    phones: ["(509) 555-0177", "(509) 555-0188"],
  });
  assert.equal(next.name, "Jordan Park");
  assert.equal(next.initials, "JP");
  assert.equal(next.company, "Brightpath");
  assert.equal(next.phone, "(509) 555-0177");
  assert.deepEqual(next.extraPhones, ["(509) 555-0188"]);
  assert.equal(next.hasUserEdits, true);
  // Untouched fields keep what was detected.
  assert.equal(next.title, "Project Manager");
});

test("an edited empty field clears the detected value", () => {
  const next = applyContactOverride(jordan, { company: "" });
  assert.equal(next.company, undefined);
});

test("a corrected email is shown but the contact stays keyed by its mail address", () => {
  const next = applyContactOverride(jordan, { email: "jordan.park@brightpath.example" });
  assert.equal(next.email, "jordan@brightpath.example");
  assert.equal(next.displayEmail, "jordan.park@brightpath.example");
});

test("removing the override goes back to detected and drops edit markers", () => {
  const edited = applyContactOverride(jordan, { name: "Jordan Park", websites: ["brightpath.example"] });
  void edited;
  const reset = applyContactOverride(jordan, undefined);
  assert.equal(reset.name, "Jordan");
  assert.equal(reset.initials, "J");
  assert.equal(reset.website, "https://brightpath.example");
  assert.equal(reset.hasUserEdits, undefined);
});

test("a company domain fills an empty website, and a cleared website stays empty", () => {
  assert.equal(applyContactOverride(jordan, undefined).website, "https://brightpath.example");
  const cleared = applyContactOverride({ ...jordan, website: "https://brightpath.example" }, { websites: [] });
  assert.equal(cleared.website, undefined);
  const gmail = applyContactOverride({ ...jordan, email: "a@gmail.com" }, undefined);
  assert.equal(gmail.website, undefined);
  const signed = applyContactOverride({ ...jordan, website: "https://www.leehayes.com" }, undefined);
  assert.equal(signed.website, "https://www.leehayes.com");
  const mailHost = applyContactOverride({ ...jordan, email: "steven.philbin@mail.leehayes.com" }, undefined);
  assert.equal(mailHost.website, "https://leehayes.com");
});

test("overrides are kept in localStorage so they survive restarts", () => {
  const memory = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  };
  setContactOverride("jordan@brightpath.example", { name: "Jordan Park" });
  assert.deepEqual(JSON.parse(memory.get("z8l-contact-overrides")!), {
    "jordan@brightpath.example": { name: "Jordan Park" },
  });
  setContactOverride("jordan@brightpath.example", null);
  assert.deepEqual(JSON.parse(memory.get("z8l-contact-overrides")!), {});
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

test("overrides survive a resync that rewrites the people map", () => {
  setContactOverride("jordan@brightpath.example", { name: "Jordan Park" });
  const resynced = { "jordan@brightpath.example": { ...jordan, name: "Casey Lin" } };
  const shown = applyContactOverrides(resynced, getContactOverrides());
  assert.equal(shown["jordan@brightpath.example"]!.name, "Jordan Park");
  setContactOverride("jordan@brightpath.example", null);
});

test("stored overrides are validated", () => {
  assert.deepEqual(
    normalizeOverrides({
      " Jordan@Brightpath.example ": { name: " Jordan Park ", phones: ["1", 2, ""], bogus: true },
      "": { name: "x" },
      "empty@example.com": {},
    }),
    { "jordan@brightpath.example": { name: "Jordan Park", phones: ["1"] } },
  );
});

test("the edit form only stores fields the user changed", () => {
  const detected = draftFromPerson(jordan);
  const draft = { ...detected, title: "Operations Lead" };
  assert.deepEqual(overrideFromDraft(draft, detected, undefined, jordan.email), { title: "Operations Lead" });
  assert.equal(overrideFromDraft(detected, detected, undefined, jordan.email), null);
});

test("adding and removing extra phones, websites and addresses", () => {
  assert.deepEqual(addDraftEntry(["a"]), ["a", ""]);
  assert.deepEqual(removeDraftEntry(["a", "b"], 0), ["b"]);
  assert.deepEqual(removeDraftEntry(["a"], 0), [""]);
  const detected = draftFromPerson(jordan);
  const draft = { ...detected, addresses: ["12 Harbor Blvd.", "Bay City, FL 33706"] };
  assert.deepEqual(overrideFromDraft(draft, detected, undefined, jordan.email), {
    addresses: ["12 Harbor Blvd.", "Bay City, FL 33706"],
  });
});
