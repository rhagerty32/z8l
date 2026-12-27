import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { isRichLayoutEmail, marketingHitCount } from "./emailLayout.ts";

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

test("a review notice from a person stays a chat bubble", () => {
  const html = `
    <div style="display:none">No action needed — this sends automatically at 5:44 PM MT.</div>
    <table role="presentation" width="560" bgcolor="#ffffff">
      <tr><td>Review Window</td></tr>
      <tr><td>Hey Bob, a question about citations.</td></tr>
      <tr><td><a href="mailto:bob@parkpliant.com">bob@parkpliant.com</a></td></tr>
    </table>
  `;
  assert.equal(
    isRichLayoutEmail(html, { subject: "Review: Multiple Citation handling", from: "cayson@spotparking.com" }),
    false,
  );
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

test("an MJML login notice is a designed HTML email", () => {
  const html = `
    <div class="mj-column-per-100 outlook-group-fix" style="width:100%">
      <table role="presentation" width="100%">
        <tr><td>
          <table role="presentation"><tr><td>
            <img alt="ExampleCo" src="https://cdn.example.test/logo-light.png" width="63" height="24">
          </td></tr></table>
        </td></tr>
        <tr><td>
          <h1>We've noticed a new login</h1>
          <p>Hi Alex Rivera,</p>
          <p>We're notifying you of a new login to your Example Account.</p>
        </td></tr>
      </table>
    </div>
  `;
  assert.equal(
    isRichLayoutEmail(html, { subject: "New login to your Example Account", from: "noreply@example.test" }),
    true,
  );
});

test("one unsubscribe copied into body and HTML still counts as one marketing phrase", () => {
  const footer = "You’re subscribed to alerts. Manage your communication preferences or unsubscribe.";
  assert.equal(marketingHitCount(footer), 1);
  assert.equal(marketingHitCount(`${footer}\n${footer}`), 1);
  assert.equal(marketingHitCount(`${footer}\nPlease unsubscribe here or manage your preferences.`), 2);
});

test("a person who mentions unsubscribe stays a chat bubble", () => {
  const html = `<p>Please unsubscribe me from that vendor list when you get a chance. I already emailed them twice this week.</p>`;
  assert.equal(isRichLayoutEmail(html, { subject: "Vendor list", from: "ryan@hagerty.com" }), false);
});

test("an Outlook Word xmlns on a designed notice is not compose chrome", () => {
  const html = `
    <html xmlns:w="urn:schemas-microsoft-com:office:word">
      <table bgcolor="#f6f9fc" width="100%">
        <tr><td>
          <table width="600" bgcolor="#ffffff" align="center">
            <tr><td>
              <table width="600">
                <tr><td>Hello,</td></tr>
                <tr><td>To avoid restrictions, finish these requirements.</td></tr>
                <tr><td><a href="https://example.test/account">View account</a></td></tr>
              </table>
              <table width="600" bgcolor="#eef">
                <tr><td>
                  <table width="560">
                    <tr><td>Provide a document</td></tr>
                    <tr><td>Due next week</td></tr>
                  </table>
                </td></tr>
              </table>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </html>
  `;
  assert.equal(
    isRichLayoutEmail(html, { subject: "Example Parking LLC will be restricted soon", from: "notifications@example.test" }),
    true,
  );
});
