import test from "node:test";
import assert from "node:assert/strict";
import {
  includedBy,
  isAutomatedAddress,
  isExcluded,
  isMemberAddress,
  parseDomainInput,
  parseEmailInput,
  parseExclusionInput,
  parseKeywordRuleInput,
  sanitizeRules,
} from "./spaceRules.ts";
import { rules } from "./spaceTestKit.ts";

test("domain input accepts @domain, bare domain, URL and an address; rejects junk", () => {
  assert.equal(parseDomainInput("@EvolutionPGS.com"), "evolutionpgs.com");
  assert.equal(parseDomainInput("https://www.parkrevpass.com/pricing"), "parkrevpass.com");
  assert.equal(parseDomainInput("carly@evolutionpgs.com"), "evolutionpgs.com");
  assert.equal(parseDomainInput("localhost"), null);
  assert.equal(parseDomainInput("10.0.0.1"), null);
  assert.equal(parseDomainInput("not a domain"), null);
});

test("email input normalizes names and mailto", () => {
  assert.equal(parseEmailInput("Marcus Hale <Marcus.Hale.Ops@gmail.com>"), "marcus.hale.ops@gmail.com");
  assert.equal(parseEmailInput("mailto:a@b.co"), "a@b.co");
  assert.equal(parseEmailInput("nope"), null);
});

test("exclusions: full address, @domain, and local part on any domain", () => {
  assert.equal(parseExclusionInput("noreply@evolutionpgs.com"), "noreply@evolutionpgs.com");
  assert.equal(parseExclusionInput("@spam.example.com"), "@spam.example.com");
  assert.equal(parseExclusionInput("noreply@"), "noreply@");
  assert.equal(parseExclusionInput("example.com"), "@example.com");
  const r = rules({ domains: ["evolutionpgs.com"], exclusions: ["noreply@", "@billing.evolutionpgs.com"] });
  assert.equal(isExcluded("noreply@evolutionpgs.com", r), "noreply@");
  assert.equal(isExcluded("x@billing.evolutionpgs.com", r), "@billing.evolutionpgs.com");
  assert.equal(isExcluded("carly@evolutionpgs.com", r), null);
});

test("subdomains match a domain rule; exclusions beat includes", () => {
  const r = rules({ domains: ["evolutionpgs.com"], emails: ["marcus@gmail.com"], exclusions: ["billing@evolutionpgs.com"] });
  assert.deepEqual(includedBy("ops@mail.evolutionpgs.com", r), { kind: "domain", domain: "evolutionpgs.com" });
  assert.deepEqual(includedBy("marcus@gmail.com", r), { kind: "email" });
  assert.equal(includedBy("someone@notevolutionpgs.com", r), null);
  assert.equal(isMemberAddress("billing@evolutionpgs.com", r), false);
  assert.equal(isMemberAddress("carly@evolutionpgs.com", r), true);
});

test("keyword rule input", () => {
  assert.deepEqual(parseKeywordRuleInput("label: Clients/EPGS"), { kind: "label", value: "Clients/EPGS" });
  assert.deepEqual(parseKeywordRuleInput('subject: "RevPASS"'), { kind: "subject", value: "RevPASS" });
  assert.deepEqual(parseKeywordRuleInput("New Bern"), { kind: "keyword", value: "New Bern" });
  assert.equal(parseKeywordRuleInput("   "), null);
});

test("automated senders and meeting note-takers are not people", () => {
  for (const email of ["noreply@x.com", "no-reply@x.com", "notifications@github.com", "executive-assistant@e.read.ai", "gemini-notes@google.com", "calendar-notification@google.com"]) {
    assert.equal(isAutomatedAddress(email), true, email);
  }
  for (const email of ["carly@evolutionpgs.com", "readall@gmail.com", "ops@notread.ai.example.com"]) {
    assert.equal(isAutomatedAddress(email), false, email);
  }
});

test("sanitizeRules sorts and de-duplicates so equal edits compare equal", () => {
  const a = sanitizeRules(rules({ domains: ["b.com", "a.com", "a.com"], keywordRules: [{ kind: "keyword", value: "X" }, { kind: "keyword", value: "x" }] }));
  assert.deepEqual(a.domains, ["a.com", "b.com"]);
  assert.equal(a.keywordRules.length, 1);
});
