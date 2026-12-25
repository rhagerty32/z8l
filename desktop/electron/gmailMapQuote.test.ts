import assert from "node:assert/strict";
import test from "node:test";
import { clipMime } from "./gmailMap.js";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

const html = [
  "<div>Thanks, I will take a look.</div>",
  "<br>",
  '<div class="gmail_quote">',
  '<div dir="ltr" class="gmail_attr">On Sun, Dec 20, 2026 at 5:04 PM Maya Chen &lt;<a href="mailto:maya@northline.co">maya@northline.co</a>&gt; wrote:<br></div>',
  '<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">',
  "<div>Can you review the lot plan?</div>",
  "</blockquote></div>",
].join("");

const plain = [
  "Thanks, I will take a look.",
  "",
  "On Sun, Dec 20, 2026 at 5:04 PM Maya Chen <maya@northline.co> wrote:",
  "> Can you review the lot plan?",
].join("\n");

const shortHtml = html.replace("Thanks, I will take a look.", "Yes.");

test("clipMime round-trips a z8l reply and keeps the bubble body clean", () => {
  const clipped = clipMime(
    {
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { size: plain.length, data: b64(plain) } },
        { mimeType: "text/html", body: { size: html.length, data: b64(html) } },
      ],
    },
    { senderName: "Ryan Hagerty", senderEmail: "ryan@spotparking.app" },
  );
  assert.equal(clipped.body.trim(), "Thanks, I will take a look.");
  assert.doesNotMatch(clipped.body, /wrote:/);
  assert.doesNotMatch(clipped.htmlBody ?? "", /wrote:/);
  assert.doesNotMatch(clipped.htmlBody ?? "", /gmail_quote/);
  assert.match(clipped.quoted ?? "", /wrote:/);
  assert.match(clipped.quoted ?? "", /lot plan/);
  assert.match(clipped.rawHtml ?? "", /gmail_quote/);
});

test("clipMime splits a short reply from the generated quote", () => {
  const clipped = clipMime({
    mimeType: "text/html",
    body: { size: shortHtml.length, data: b64(shortHtml) },
  });
  assert.equal(clipped.body.trim(), "Yes.");
  assert.doesNotMatch(clipped.body, /wrote:/);
  assert.match(clipped.quoted ?? "", /lot plan/);
});

test("clipMime splits earlier Zendesk comments out of the bubble", () => {
  const html = [
    '<table class="zd-liquid-comment"><tr><td>Please refund the sales tax.</td></tr>',
    '<tr><td><div class="signature">Best regards,<br>Gianina<br>Short Code Operations</div></td></tr></table>',
    '<table class="zd-liquid-comment"><tr><td>Thanks for following up on the refund.</td></tr></table>',
  ].join("");
  const clipped = clipMime(
    { mimeType: "text/html", body: { size: html.length, data: b64(html) } },
    { senderName: "Gianina Vicente (Twilio Support)", senderEmail: "support@twilio.zendesk.com" },
  );
  assert.match(clipped.body, /Please refund the sales tax/);
  assert.doesNotMatch(clipped.body, /Thanks for following up/);
  assert.match(clipped.quoted ?? "", /Thanks for following up/);
  assert.match(clipped.signatureBody ?? "", /Gianina/);
});

test("clipMime splits the plain-text quote part when HTML is absent", () => {
  const clipped = clipMime({
    mimeType: "text/plain",
    body: { size: plain.length, data: b64(plain) },
  });
  assert.equal(clipped.body.trim(), "Thanks, I will take a look.");
  assert.match(clipped.quoted ?? "", /Maya Chen <maya@northline\.co> wrote:/);
  assert.doesNotMatch(clipped.body, /wrote:/);
});

test("clipMime splits a plaintext reply that starts with the quoted original", () => {
  const leading = [
    "On 2026-12-24 11:30, Jordan Lee wrote:",
    "> Hi Sam, here is the parking software guide we published.",
    "",
    "Hi Jordan,",
    "Thanks for sending this over. I will review the guide this week.",
  ].join("\n");
  const clipped = clipMime({
    mimeType: "text/plain",
    body: { size: leading.length, data: b64(leading) },
  });
  assert.match(clipped.body, /Hi Jordan/);
  assert.match(clipped.body, /review the guide/);
  assert.doesNotMatch(clipped.body, /wrote:/);
  assert.match(clipped.quoted ?? "", /On 2026-12-24 11:30, Jordan Lee wrote:/);
  assert.match(clipped.quoted ?? "", /parking software guide/);
});

test("clipMime keeps heading credentials off the next signature line", () => {
  const html = [
    "<div>See you Thursday.</div>",
    '<div class="gmail_signature">',
    "<h2>Jordan Lee, PEC</h2>",
    "<p>CRO</p>",
    '<p><a href="mailto:jordan@northline.test">jordan@northline.test</a></p>',
    "</div>",
  ].join("");
  const clipped = clipMime(
    { mimeType: "text/html", body: { size: html.length, data: b64(html) } },
    { senderName: "Jordan Lee", senderEmail: "jordan@northline.test" },
  );
  assert.match(clipped.body, /See you Thursday/);
  assert.doesNotMatch(clipped.body, /PEC/);
  assert.doesNotMatch(clipped.signatureBody ?? "", /PECCRO/);
  assert.match(clipped.signatureBody ?? "", /PEC/);
  assert.match(clipped.signatureBody ?? "", /CRO/);
});
