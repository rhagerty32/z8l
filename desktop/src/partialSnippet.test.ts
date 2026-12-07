import assert from "node:assert/strict";
import test from "node:test";
import { partialSnippetText, SNIPPET_CUT_LENGTH } from "./partialSnippet.ts";

const long = (tail: string) => `${"Hi Ryan, quick update on the lot schedule for next week. ".repeat(4)}${tail}`.trim();

test("a snippet Gmail cut mid-sentence ends on a whole word with an ellipsis", () => {
  const snippet = long("I have");
  assert.ok(snippet.length >= SNIPPET_CUT_LENGTH);
  const out = partialSnippetText(snippet);
  assert.ok(out.endsWith("\u2026"), out);
  assert.ok(!out.endsWith("have\u2026"), "the possibly cut last word is dropped");
  assert.ok(out.endsWith(" I\u2026"), out);
});

test("a fragment of a word is never shown", () => {
  const out = partialSnippetText(long("See you tomorr"));
  assert.ok(out.endsWith("you\u2026"), out);
});

test("a short complete snippet is left alone", () => {
  assert.equal(partialSnippetText("Thanks!"), "Thanks!");
  assert.equal(partialSnippetText("Sounds good. See you then."), "Sounds good. See you then.");
});

test("a short snippet that stops mid-sentence still reads as partial", () => {
  assert.equal(partialSnippetText("Can you send me the"), "Can you send me the\u2026");
});

test("trailing commas, dashes and Gmail's own dots do not sit before the ellipsis", () => {
  assert.equal(partialSnippetText("Here is the plan,"), "Here is the plan\u2026");
  assert.equal(partialSnippetText("Two options \u2014"), "Two options\u2026");
  assert.equal(partialSnippetText("More below..."), "More below\u2026");
  assert.equal(partialSnippetText("More below\u2026"), "More below\u2026");
});

test("whitespace collapses and empty stays empty", () => {
  assert.equal(partialSnippetText("  \n "), "");
  assert.equal(partialSnippetText("line one\n\nline two"), "line one line two\u2026");
});
