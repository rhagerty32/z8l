import assert from "node:assert/strict";
import test from "node:test";
import { linkSegments } from "./messageLinks.ts";

test("plain text stays plain when it has no link", () => {
  assert.deepEqual(linkSegments("See you Friday."), [{ text: "See you Friday.", href: null }]);
});

test("http and mailto addresses become links and keep trailing punctuation outside", () => {
  assert.deepEqual(linkSegments("Receipt: https://example.com/r, thanks."), [
    { text: "Receipt: ", href: null },
    { text: "https://example.com/r", href: "https://example.com/r" },
    { text: ", thanks.", href: null },
  ]);
  assert.deepEqual(linkSegments("Write mailto:ada@z8l.app."), [
    { text: "Write ", href: null },
    { text: "mailto:ada@z8l.app", href: "mailto:ada@z8l.app" },
    { text: ".", href: null },
  ]);
});
