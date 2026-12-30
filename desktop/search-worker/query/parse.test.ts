import assert from "node:assert/strict";
import test from "node:test";
import { isIdentifier, lexQuery, parseQuery } from "./parse.ts";
import { buildMatch } from "./fts.ts";

test("quoted phrases stay together, behind - and op: too", () => {
  const tokens = lexQuery('"revenue share" -"profit split" subject:"q4 plan" carly');
  assert.deepEqual(
    tokens.map((t) => [t.text, t.quoted, t.negated, t.op ?? ""]),
    [
      ["revenue share", true, false, ""],
      ["profit split", true, true, ""],
      ["q4 plan", true, false, "subject"],
      ["carly", false, false, ""],
    ],
  );
});

test("identifiers become phrases and keep the query exact-only", () => {
  for (const id of ["SPOT-2592", "INV-10442", "carly@epgs.com", "7ABC123", "ABC-1234"]) {
    assert.equal(isIdentifier(id), true, id);
    const parsed = parseQuery(`${id} `);
    assert.equal(parsed.terms[0]?.phrase, true, id);
    assert.equal(parsed.semantic, false, id);
  }
  assert.equal(isIdentifier("revenue"), false);
  assert.equal(buildMatch(parseQuery("SPOT-2592 ").terms), '"SPOT-2592"');
});

test("the word being typed is a prefix; a trailing space ends it", () => {
  assert.equal(buildMatch(parseQuery("revenu").terms), '"revenu"*');
  assert.equal(buildMatch(parseQuery("revenue ").terms), '"revenue"');
  assert.equal(buildMatch(parseQuery("revenue share").terms), '"revenue" AND "share"*');
});

test("-word excludes; operators become filters", () => {
  const parsed = parseQuery("from:carly to:me label:clients has:attachment type:pdf in:sent is:unread -invoice fees ");
  assert.deepEqual(parsed.filters.from, ["carly"]);
  assert.deepEqual(parsed.filters.to, ["me"]);
  assert.deepEqual(parsed.filters.label, ["clients"]);
  assert.equal(parsed.filters.hasAttachment, true);
  assert.deepEqual(parsed.filters.fileTypes, ["pdf"]);
  assert.deepEqual(parsed.filters.mailbox, ["sent"]);
  assert.equal(parsed.filters.unread, true);
  assert.deepEqual(parsed.excludes, ["invoice"]);
  assert.equal(buildMatch(parsed.terms), '"fees"');
});

test("has:pdf works like type:pdf; is:pinned and in:snoozed are renderer post-filters", () => {
  assert.deepEqual(parseQuery("has:pdf").filters.fileTypes, ["pdf"]);
  const parsed = parseQuery("is:pinned in:snoozed lunch ");
  assert.deepEqual(parsed.postFilters, { pinned: true, snoozed: true });
  assert.equal(parsed.filters.mailbox.length, 0);
});

test("subject: and filename: are FTS column filters", () => {
  assert.equal(buildMatch(parseQuery("subject:quote filename:tradewinds ").terms), 'subject : "quote" AND filename : "tradewinds"');
});

test("semantic runs only for real free text", () => {
  assert.equal(parseQuery("profit split").semantic, true);
  assert.equal(parseQuery("revenue").semantic, true);
  assert.equal(parseQuery("fee").semantic, false);
  assert.equal(parseQuery("from:carly").semantic, false);
  assert.equal(parseQuery('"exact phrase"').semantic, false);
  assert.equal(parseQuery("SPOT-2592").semantic, false);
});

test("in:anywhere is a valid mailbox scope, not impossible", () => {
  const anywhere = parseQuery("in:anywhere revenue ");
  assert.equal(anywhere.impossible, false);
  assert.equal(anywhere.filters.anywhere, true);
  assert.deepEqual(anywhere.filters.mailbox, []);
  assert.equal(anywhere.empty, false);
  const trash = parseQuery("in:trash revenue ");
  assert.deepEqual(trash.filters.mailbox, ["trash"]);
  assert.equal(trash.filters.anywhere, false);
  assert.equal(parseQuery("in:nowhereland").impossible, true);
});

test("unknown operator values match nothing; a dangling operator is ignored when other words exist", () => {
  assert.equal(parseQuery("is:banana").impossible, true);
  const parsed = parseQuery("carly from:");
  assert.equal(parsed.impossible, false);
  assert.equal(parsed.terms.length, 1);
  assert.equal(parseQuery("").empty, true);
  assert.equal(parseQuery("   ").empty, true);
});

test("list/category/deliveredto/rfc822msgid/has:drive/is:important/around are renderer post-filters, not impossible", () => {
  for (const q of [
    "list:foo",
    "category:primary",
    "category:personal",
    "deliveredto:alias@example.com",
    "rfc822msgid:abc123@mail.gmail.com",
    "has:drive",
    "has:document",
    "has:spreadsheet",
    "has:presentation",
    "has:youtube",
    "has:userlabels",
    "has:nouserlabels",
    "is:important",
    "is:starred",
    "holiday around 5 vacation",
  ]) {
    const parsed = parseQuery(q);
    assert.equal(parsed.impossible, false, q);
    assert.equal(parsed.empty, false, q);
    assert.equal(parsed.postFilters.rendererMatch, true, q);
  }
  assert.equal(parseQuery("list:foo").empty, false);
  assert.equal(parseQuery("has:attachment").filters.hasAttachment, true);
  assert.equal(parseQuery("has:attachment").postFilters.rendererMatch, undefined);
  assert.equal(parseQuery("has:pdf").filters.fileTypes[0], "pdf");
  assert.equal(parseQuery("has:banana").impossible, true);
  assert.equal(parseQuery("category:unknown").impossible, true);
  const around = parseQuery("holiday around 5 vacation");
  assert.equal(around.terms.length, 0);
  assert.equal(around.semantic, false);
});

test("cc/bcc/date/size operators are renderer post-filters, not literal text", () => {
  for (const q of ["cc:ops", "bcc:audit", "before:2026/01/31", "after:2026/01/01", "older_than:30d", "newer_than:7d", "larger:10M", "smaller:500K", "-from:maya", "-label:work", "is:snoozed"]) {
    const parsed = parseQuery(q);
    assert.equal(parsed.impossible, false, q);
    assert.equal(parsed.empty, false, q);
    assert.equal(parsed.terms.length, 0, q);
  }
  assert.equal(parseQuery("cc:ops").postFilters.rendererMatch, true);
  assert.equal(parseQuery("-from:maya").postFilters.rendererMatch, true);
  assert.equal(parseQuery("is:snoozed").postFilters.snoozed, true);
});

test("OR and brace groups abstain locally instead of matching literally", () => {
  assert.equal(parseQuery("invoice OR receipt").impossible, true);
  assert.equal(parseQuery("{from:a from:b}").impossible, true);
  assert.equal(parseQuery('"this OR that"').impossible, false);
});

test("natural dates become sent_at bounds", () => {
  const now = new Date(2026, 11, 29).getTime(); // Dec 29, 2026 local
  const lastMarch = parseQuery("invoice last march", now);
  assert.equal(lastMarch.filters.sentAfter, new Date(2026, 2, 1).getTime());
  assert.equal(lastMarch.filters.sentBefore, new Date(2026, 3, 1).getTime());
  assert.deepEqual(lastMarch.terms.map((t) => t.text), ["invoice"]);
  const lastWeek = parseQuery("invoice last week", now);
  assert.equal(lastWeek.filters.sentAfter, now - 7 * 86_400_000);
  const before = parseQuery("contract before april 2026", now);
  assert.equal(before.filters.sentBefore, new Date(2026, 3, 1).getTime());
  const inMonth = parseQuery("receipt in june 2025", now);
  assert.equal(inMonth.filters.sentAfter, new Date(2025, 5, 1).getTime());
  assert.equal(inMonth.filters.sentBefore, new Date(2025, 6, 1).getTime());
});

test("natural dates never destroy quoted phrases or operator values", () => {
  const now = new Date(2026, 11, 29).getTime();
  const phrase = parseQuery('"last march" invoice ', now);
  assert.equal(phrase.filters.sentAfter, null);
  assert.equal(phrase.filters.sentBefore, null);
  assert.deepEqual(phrase.terms.map((t) => t.text), ["last march", "invoice"]);
  assert.equal(phrase.terms[0]?.phrase, true);
  const subject = parseQuery('subject:"last week" ', now);
  assert.equal(subject.filters.sentAfter, null);
  assert.deepEqual(subject.terms.map((t) => t.text), ["last week"]);
  assert.equal(subject.terms[0]?.column, "subject");
  const label = parseQuery("label:last invoice ", now);
  assert.equal(label.filters.sentAfter, null);
  assert.deepEqual(label.filters.label, ["last"]);
  const negated = parseQuery('-"in march 2025" invoice ', now);
  assert.equal(negated.filters.sentAfter, null);
  assert.deepEqual(negated.excludes, ["in march 2025"]);
  // Free-text dates still extract alongside a protected phrase.
  const mixed = parseQuery('"last march" invoice last week', now);
  assert.equal(mixed.filters.sentAfter, now - 7 * 86_400_000);
  assert.deepEqual(mixed.terms.map((t) => t.text), ["last march", "invoice"]);
});

test("synonyms expand free terms only, as an OR group", () => {
  const parsed = parseQuery("invoice ");
  assert.deepEqual(parsed.terms[0]?.alternatives, ["bill", "receipt"]);
  assert.match(buildMatch(parsed.terms) ?? "", /\("invoice" OR "bill" OR "receipt"\)/);
  const phrase = parseQuery('"invoice" ');
  assert.equal(phrase.terms[0]?.alternatives, undefined);
});
