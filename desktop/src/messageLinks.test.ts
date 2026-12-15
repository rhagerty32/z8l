import assert from "node:assert/strict";
import test from "node:test";
import { emailFromLinkClick, emailFromMailto, linkSegments } from "./messageLinks.ts";

test("plain text stays plain when it has no link", () => {
  assert.deepEqual(linkSegments("See you Friday."), [{ text: "See you Friday.", href: null }]);
});

test("a mailto link yields the address, and other links do not", () => {
  assert.equal(emailFromMailto("mailto:bwebster@parkpliant.com"), "bwebster@parkpliant.com");
  assert.equal(emailFromMailto("mailto:Bob%20Webster%20<BWebster@Parkpliant.com>?subject=Hi"), "bwebster@parkpliant.com");
  assert.equal(emailFromMailto("https://parkpliant.com"), null);
  assert.equal(emailFromMailto("mailto:not-an-address"), null);
  const link = { nodeType: 1, closest: () => ({ getAttribute: () => "mailto:ada@z8l.app" }) };
  assert.equal(emailFromLinkClick(link), "ada@z8l.app");
  assert.equal(emailFromLinkClick(null), null);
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
