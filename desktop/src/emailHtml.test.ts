import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { emailHtmlForBubble, emailHtmlForRawDocument } from "./emailHtml.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
});

test("a marketing stack drops logos, the hero, and the duplicate mobile copy", () => {
  const html = emailHtmlForBubble(`
    <table>
      <tr><td><a href="https://example.com/logo"><img src="https://cdn.example/logo.png" alt="Capital One" width="320" height="48"></a></td></tr>
      <tr><td><a href="https://example.com/hero"><img src="https://cdn.example/hero.png" alt="" width="600" height="360"></a></td></tr>
      <tr><td><a href="https://example.com/hero-2"><img src="https://cdn.example/hero.png" alt=""></a></td></tr>
      <tr><td>Your TransUnion credit report has been updated.</td></tr>
    </table>
  `);
  assert.match(html, /credit report has been updated/);
  assert.doesNotMatch(html, /<img/i);
});

test("photos a person embedded stay, including one ordinary remote picture", () => {
  const html = emailHtmlForBubble(`
    <p>Look at the dock.</p>
    <img src="cid:photo1" alt="dock">
    <img src="https://example.com/sunset.jpg" alt="sunset">
  `);
  assert.match(html, /cid:photo1/);
  assert.match(html, /sunset\.jpg/);
  assert.match(html, /Look at the dock/);
});

test("several unlinked photos stay even when a logo is removed", () => {
  const html = emailHtmlForBubble(`
    <p>From the hike.</p>
    <img src="https://example.com/one.jpg" alt="ridge">
    <img src="https://example.com/two.jpg" alt="lake">
    <img src="https://example.com/three.jpg" alt="camp">
    <img src="https://cdn.example/logo.png" alt="Acme logo" width="180" height="40">
  `);
  assert.match(html, /one\.jpg/);
  assert.match(html, /two\.jpg/);
  assert.match(html, /three\.jpg/);
  assert.doesNotMatch(html, /logo\.png/);
});

test("paragraph margins stay as a blank line between blocks", () => {
  const html = emailHtmlForBubble(`
    <div style="font-size: 12pt">Hey Ryan &amp; Team,</div>
    <div style="margin-top: 1em; margin-bottom: 1em">Below is the current breakdown.</div>
    <div style="margin: 1em 0">I know some of these properties are already on the list.</div>
    <div style="margin-top: 0; margin-bottom: 0">Thanks!</div>
  `);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const divs = [...doc.querySelectorAll("div")];
  assert.equal(divs[0]?.className, "");
  assert.equal(divs[0]?.textContent, "Hey Ryan & Team,");
  assert.equal(divs[1]?.classList.contains("z8l-gap-before"), true);
  assert.equal(divs[1]?.classList.contains("z8l-gap-after"), true);
  assert.equal(divs[2]?.classList.contains("z8l-gap-before"), true);
  assert.equal(divs[2]?.classList.contains("z8l-gap-after"), true);
  assert.equal(divs[3]?.className, "");
});

test("a data table stays a grid inside the message, and a layout table does not", () => {
  const html = emailHtmlForBubble(`
    <p>Below is the current breakdown.</p>
    <table>
      <tr><td>Property / Site</td><td>EGPS Revenue Share</td><td>Discount Allowance</td></tr>
      <tr><td>1045. Tradewind Resorts</td><td>5%</td><td>—</td></tr>
      <tr><td>1046. DoubleTree New Bern</td><td>10%</td><td>—</td></tr>
    </table>
    <table><tr><td>Thanks!</td></tr></table>
  `);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const grid = doc.querySelector("table.z8l-grid");
  assert.ok(grid);
  assert.equal(grid?.parentElement?.className, "z8l-grid-scroll");
  assert.equal(grid?.parentElement?.parentElement?.querySelector("[data-z8l-grid-full]")?.getAttribute("aria-label"), "View full screen");
  assert.equal(grid?.querySelectorAll("tr").length, 3);
  assert.equal(grid?.querySelector("tr")?.className, "z8l-grid-head");
  assert.match(grid?.textContent ?? "", /Tradewind Resorts/);
  assert.equal(doc.querySelectorAll("table").length, 1);
  assert.match(html, /Thanks!/);
});

test("a gmail quote starts collapsed behind the ellipsis, and the signature stays out", () => {
  const html = emailHtmlForRawDocument(
    `<div>I think it's working</div><div class="gmail_quote"><div class="gmail_attr">On Sat wrote:</div><blockquote class="gmail_quote">Yoooo how's it going?</blockquote></div><div class="gmail_signature">Ryan Hagerty</div>`,
    { gmailQuotes: true },
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  const quote = doc.querySelector("div.gmail_quote");
  const toggle = quote?.previousElementSibling;
  assert.equal(quote?.classList.contains("z8l-quote-collapsed"), true);
  assert.equal(toggle?.getAttribute("data-z8l-quote-toggle"), "");
  assert.equal(toggle?.getAttribute("aria-expanded"), "false");
  assert.equal(doc.querySelectorAll("[data-z8l-quote-toggle]").length, 1);
  const signature = doc.querySelector(".gmail_signature");
  assert.equal(quote?.contains(signature), false);
  assert.match(html, /padding:18px 22px 22px/);
});
