import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { isRichLayoutEmail, looksLikeHumanMailbox, marketingHitCount } from "./emailLayout.ts";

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

test("a nested-table campaign notice stays a designed HTML email", () => {
  const html = `
    <html class="sg-campaigns">
      <!--[if mso]><o:PixelsPerInch>96</o:PixelsPerInch><![endif]-->
      <table role="presentation" width="100%" bgcolor="#f4f4f4">
        <tr><td align="center">
          <table role="presentation" width="600" bgcolor="#ffffff">
            <tr><td>
              <table role="presentation" width="600">
                <tr><td><h1>Your campaign was rejected</h1></td></tr>
                <tr><td>Action is required before messaging can proceed.</td></tr>
                <tr><td><strong>Account SID:</strong> AC00000000000000000000000000000000</td></tr>
                <tr><td><a href="https://notify.example.test/campaigns">Review the campaign</a></td></tr>
              </table>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </html>
  `;
  assert.equal(
    isRichLayoutEmail(html, {
      subject: "Action required: campaign was rejected",
      from: "a2p10dlc@notify.example.test",
    }),
    true,
  );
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

test("a Gmail reply with a signature logo stays a chat bubble", () => {
  const html = [
    "<div dir=\"auto\">Yes, if Alex can double check. Tandem is pre capture.</div>",
    "<div dir=\"auto\"><br></div>",
    '<div data-smartmail="gmail_signature">',
    '<div><a href="https://meetings.example.test/alex">Book Meeting w/Alex</a></div>',
    '<img src="https://cdn.example.test/Email%20Signature%20Assets/Long%20Logo%20Dark.png" width="200" height="200">',
    "Alex Rivera, CPP PECP",
    "<div>Example Parking | VP of Sales</div>",
    '<div>(m) 555-010-0260</div>',
    '<img src="https://cdn.example.test/badge.jpg">',
    "</div>",
    '<div class="gmail_quote">',
    '<div class="gmail_attr">On Sun, Dec 20, 2026, 13:17 Sam Ortiz wrote:</div>',
    '<blockquote class="gmail_quote">I think that\'s pretty solid.</blockquote>',
    "</div>",
  ].join("");
  assert.equal(
    isRichLayoutEmail(html, {
      subject: "Scope and pricing – Internal Review",
      from: "alex@exampleparking.test",
    }),
    false,
  );
});

test("product and reward mailboxes are not treated as a person", () => {
  assert.equal(looksLikeHumanMailbox("alex@exampleparking.test"), true);
  assert.equal(looksLikeHumanMailbox("jane2@northline.test"), true);
  assert.equal(looksLikeHumanMailbox("jane2smith@northline.test"), true);
  assert.equal(looksLikeHumanMailbox("dse_na3@esign-vendor.test"), false);
  assert.equal(looksLikeHumanMailbox("a2p10dlc@notify-vendor.test"), false);
  assert.equal(looksLikeHumanMailbox("rewards@reward.gifts.test"), false);
  assert.equal(looksLikeHumanMailbox("messages-noreply@linkedin.test"), false);
});

test("a completed signing notice from a product mailbox stays designed HTML", () => {
  const html = `
    <body style="font-family:Helvetica,Arial">
      <div style="background-color:#125c86;height:4px"></div>
      <table role="presentation" align="center" width="640">
        <tr><td align="center" style="padding:28px 24px">
          <img src="https://cdn.example.test/esign-logo.png" alt="ExampleSign" width="160" height="36">
        </td></tr>
        <tr><td>
          <table role="presentation" width="100%" style="background-color:#125c86;border-radius:16px">
            <tr><td align="center" style="padding:28px 10px;color:#ffffff">
              <h1>Your document has been completed</h1>
              <a href="https://sign.example.test/view">View Completed Documents</a>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:24px">
          <p>All parties have completed Example Engagement Form (4401).</p>
        </td></tr>
      </table>
    </body>
  `;
  assert.equal(
    isRichLayoutEmail(html, {
      subject: "Completed: Please sign: Example Engagement Form (4401)",
      from: "dse_na3@esign-vendor.test",
      plainBody: "Your document has been completed. View Completed Documents.",
    }),
    true,
  );
});

test("a people-you-may-know mail with an unsubscribe footer stays designed HTML", () => {
  const html = `
    <table role="presentation" width="512" align="center" style="background-color:#ffffff">
      <tr><td align="center" style="padding:24px">
        <a href="https://social.example.test/home"><img src="https://cdn.example.test/social-logo.png" alt="Social" width="101" height="37"></a>
      </td></tr>
      <tr><td align="center">
        <h2>Do you know Jordan?</h2>
        <img src="https://cdn.example.test/avatar.png" alt="" width="96" height="96">
        <a href="https://social.example.test/connect">Connect</a>
      </td></tr>
      <tr><td style="padding:24px">
        <a href="https://social.example.test/unsubscribe">Unsubscribe</a>
        · Help
      </td></tr>
    </table>
  `;
  assert.equal(
    isRichLayoutEmail(html, {
      subject: "Someone at Northline you may know",
      from: "messages-noreply@social.example.test",
      plainBody: "Do you know Jordan? Unsubscribe · Help",
    }),
    true,
  );
});
