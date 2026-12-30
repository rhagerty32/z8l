import assert from "node:assert/strict";
import test from "node:test";
import { buildMatch, buildMatchOr, filterSql } from "./fts.ts";
import { parseQuery } from "./parse.ts";

test("plain FTS search excludes spam and includes trash", () => {
  const plain = filterSql(parseQuery("revenue "), []);
  assert.match(plain.sql, /d\.mailbox <> 'spam'/);
  assert.doesNotMatch(plain.sql, /d\.mailbox <> 'trash'/);
  assert.doesNotMatch(plain.sql, /d\.mailbox IN/);
});

test("in:trash filters to trash; in:anywhere drops mailbox exclusions", () => {
  const trash = filterSql(parseQuery("in:trash revenue "), []);
  assert.match(trash.sql, /d\.mailbox IN/);
  assert.deepEqual(trash.params.slice(0, 1), ["trash"]);
  assert.match(trash.sql, /d\.mailbox <> 'spam'/);

  const anywhere = filterSql(parseQuery("in:anywhere revenue "), []);
  assert.doesNotMatch(anywhere.sql, /d\.mailbox <> 'spam'/);
  assert.doesNotMatch(anywhere.sql, /d\.mailbox <> 'trash'/);
  assert.doesNotMatch(anywhere.sql, /d\.mailbox IN/);
});

test("in:spam keeps spam and does not add a spam exclusion", () => {
  const spam = filterSql(parseQuery("in:spam revenue "), []);
  assert.match(spam.sql, /d\.mailbox IN/);
  assert.deepEqual(spam.params.slice(0, 1), ["spam"]);
  assert.doesNotMatch(spam.sql, /d\.mailbox <> 'spam'/);
});

test("stopwords drop from AND match when content terms remain", () => {
  const match = buildMatch(parseQuery("the invoice from march ").terms)!;
  assert.doesNotMatch(match, /"the"/);
  assert.match(match, /"invoice"/);
  // All-stopword query keeps its terms rather than matching everything.
  assert.ok(buildMatch(parseQuery("the ").terms));
});

test("OR fallback match uses content terms only", () => {
  const match = buildMatchOr(parseQuery("the invoice from march ").terms)!;
  assert.match(match, /"invoice".*OR "march"/);
  assert.equal(buildMatchOr(parseQuery("invoice ").terms), null);
});
