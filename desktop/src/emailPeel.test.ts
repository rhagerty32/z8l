import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, peelEmail } from "./emailPeel.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";

test("plain peelEmail decodes Gmail entities without treating them as HTML", () => {
  const peeled = peelEmail(
    "Connecting us with him would be great. We&#39;ve put in two requests over the last month and a half through their website for a tech vendor integration and still have yet to receive a response. We&#39;",
  );
  assert.equal(peeled.visibleHtml, "");
  assert.match(peeled.visibleText, /We've put in two requests/);
  assert.doesNotMatch(peeled.visibleText, /&#39;/);
  assert.match(peeled.visibleText, /We'$/);
});

test("htmlToText decodes entities after stripping tags", () => {
  assert.equal(htmlToText("<p>We&#39;ve &amp; they&apos;re</p>").trim(), "We've & they're");
});

test("decodeHtmlEntities does not double-unescape", () => {
  assert.equal(decodeHtmlEntities(decodeHtmlEntities("We&#39;ve")), "We've");
  assert.equal(decodeHtmlEntities("&amp;#39;"), "&#39;");
});

test("peelEmail returns the remembered result for the same body and hints", () => {
  const body = "<div>Sounds good, see you then.</div><div>Thanks,<br>Maya</div>";
  const hints = { senderEmail: "maya@example.com", senderName: "Maya" };
  const first = peelEmail(body, hints);
  assert.equal(peelEmail(body, { ...hints }), first);
  assert.notEqual(peelEmail(body, { ...hints, peelSignature: false }), first);
  assert.notEqual(peelEmail(`${body} `, hints), first);
});
