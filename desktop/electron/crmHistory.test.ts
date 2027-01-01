import assert from "node:assert/strict";
import test from "node:test";
import {
  finishCrmHistory,
  htmlToText,
  parseTimestamp,
  splitAddresses,
  type CrmEmail,
} from "./crmHistory.js";

function email(id: string, timestamp: number): CrmEmail {
  return {
    source: "hubspot",
    id,
    subject: "",
    text: "",
    html: "",
    direction: "",
    from: "",
    to: [],
    cc: [],
    timestamp,
    redacted: false,
    attachmentCount: 0,
  };
}

test("finishCrmHistory dedupes, sorts newest first, caps", () => {
  const out = finishCrmHistory([email("1", 100), email("2", 300), email("1", 100), email("3", 200)]);
  assert.deepEqual(out.map((item) => item.id), ["2", "3", "1"]);
});

test("parseTimestamp handles ms, seconds, ISO, junk", () => {
  assert.equal(parseTimestamp(1700000000000), 1700000000000);
  assert.equal(parseTimestamp(1700000000), 1700000000000);
  assert.equal(parseTimestamp("2023-11-14T22:13:20.000Z"), 1700000000000);
  assert.equal(parseTimestamp("nope"), 0);
  assert.equal(parseTimestamp(null), 0);
});

test("splitAddresses handles strings and arrays", () => {
  assert.deepEqual(splitAddresses("a@x.com, b@y.com; c@z.com"), ["a@x.com", "b@y.com", "c@z.com"]);
  assert.deepEqual(splitAddresses(["a@x.com", "b@y.com, c@z.com"]), ["a@x.com", "b@y.com", "c@z.com"]);
  assert.deepEqual(splitAddresses(undefined), []);
});

test("htmlToText strips tags, scripts, entities", () => {
  const text = htmlToText("<p>Hello &amp; welcome</p><script>alert(1)</script><p>Line&nbsp;two</p>");
  assert.match(text, /Hello & welcome/);
  assert.doesNotMatch(text, /alert/);
  assert.match(text, /Line two/);
});
