import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { isRichLayoutEmail } from "./emailLayout.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
});

test("a credit alert with a presentation table is real HTML even from a brand mailbox", () => {
  const html = `
    <table role="presentation" width="600">
      <tr><td><a href="https://example.com"><img src="https://cdn.example/logo.png" alt="Capital One" width="180" height="40"></a></td></tr>
      <tr><td><a href="https://example.com/alert"><img src="https://cdn.example/warn.png" alt="" width="280" height="200"></a></td></tr>
      <tr><td>Your credit usage went up. Visit the Alerts section.</td></tr>
    </table>
  `;
  assert.equal(
    isRichLayoutEmail(html, { subject: "Ryan, your credit usage went up", from: "capitalone@email.capitalone.com" }),
    true,
  );
});

test("three tracked images are a poster", () => {
  const html = `
    <a href="https://a.example"><img src="https://cdn.example/1.png" alt=""></a>
    <a href="https://b.example"><img src="https://cdn.example/2.png" alt=""></a>
    <a href="https://c.example"><img src="https://cdn.example/3.png" alt=""></a>
    <p>Your credit usage went up.</p>
  `;
  assert.equal(isRichLayoutEmail(html, { from: "ryan@hagerty.com" }), true);
});

test("a person's note and photos stay a chat bubble", () => {
  const html = `
    <p>Does this work?</p>
    <img src="cid:photo1" alt="dock">
    <img src="https://example.com/sunset.jpg" alt="sunset">
  `;
  assert.equal(isRichLayoutEmail(html, { subject: "Does this work?", from: "ryan@hagerty.com" }), false);
});

test("a reply that only quotes a poster stays a chat bubble", () => {
  const html = `
    <p>Thanks, I'll look at the alert.</p>
    <blockquote>
      <table role="presentation"><tr><td><img src="https://cdn.example/logo.png" alt="Capital One logo" width="180" height="40"></td></tr></table>
    </blockquote>
  `;
  assert.equal(isRichLayoutEmail(html, { subject: "Re: credit usage", from: "ryan@hagerty.com" }), false);
});
