import assert from "node:assert/strict";
import test from "node:test";
import {
  containsHighlight,
  excerptAround,
  searchHighlightTerms,
  searchListLine,
  splitHighlight,
} from "./searchHighlight.ts";

test("a search highlights each word, and a quoted phrase as one span", () => {
  assert.deepEqual(searchHighlightTerms("test"), ["test"]);
  assert.deepEqual(searchHighlightTerms("order arriving"), ["order", "arriving"]);
  assert.deepEqual(searchHighlightTerms('"arriving soon"'), ["arriving soon"]);
  assert.deepEqual(searchHighlightTerms("from:ryan subject:test is:unread"), ["ryan", "test"]);
});

test("marks are case-insensitive and a longer term wins", () => {
  const parts = splitHighlight("this is a test message", ["test"]);
  assert.deepEqual(
    parts.filter((part) => part.mark).map((part) => part.value),
    ["test"],
  );
  const phrase = splitHighlight("your order is arriving soon today", ["arriving", "arriving soon"]);
  assert.deepEqual(
    phrase.filter((part) => part.mark).map((part) => part.value),
    ["arriving soon"],
  );
  assert.equal(containsHighlight("Ryan Hagerty", ["ryan"]), true);
});

test("the list line keeps a matching subject, otherwise a snippet around the words", () => {
  assert.equal(
    searchListLine("test", "hello", [{ body: "this is a test message" }], ["test"]),
    "test",
  );
  const line = searchListLine(
    "Does this work?",
    "",
    [{ body: "hello there this is a test message from the office about the shipment" }],
    ["test"],
  );
  assert.match(line, /test/);
  assert.equal(line.includes("Does this work?"), false);
  assert.match(excerptAround("this is a test message", ["test"]), /^this is a test message$/);
});
