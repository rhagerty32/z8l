import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, peelEmail, presentQuoted, splitHtmlQuote } from "./emailPeel.ts";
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

test("peelEmail cuts a Gmail wrote line that was flattened onto the reply", () => {
  const peeled = peelEmail(
    "I think it's working On Sat, Dec 5, 2026 at 5:19 PM Ryan Hagerty wrote: Yoooo how's it going? -- created with MySignature.io Ryan Hagerty BeetSaber phone: (509) 655-",
  );
  assert.equal(peeled.visibleText, "I think it's working");
  assert.match(peeled.quotedText, /^On Sat, Dec 5, 2026/);
  assert.match(peeled.quotedText, /MySignature\.io/);
});

test("an Outlook signature with // lines, office cities, and cid logos is peeled", () => {
  const html = [
    "<div>Hey guys,</div>",
    "<div>Here is the completed non-infringement opinion letter. Let me know if you have any questions about it, or if there is anything else Tyson and I can help you with.</div>",
    "<div>Thanks,</div>",
    "<div>Steven Philbin<br>//<br>Lee &amp; Hayes, PC</div>",
    "<div>Partner<br>|<br>Patent Attorney</div>",
    "<div>Steven.Philbin@leehayes.com<br>//<br>P 404.736.1860<br>//<br>leehayes.com</div>",
    "<div>Atlanta<br>/  Austin  /  Portland Metro  /  Rochester  /  Seattle  /  Spokane<br>/  Washington, D.C. Metro</div>",
    "<div>Mission:<br>To serve as trusted partners with the world’s leading innovators and brands</div>",
    "<div>Core Values:<br>Service Excellence //<br>Relationship<br>Centered //<br>Stewardship</div>",
    "<div>Connect with<br>us!</div>",
    '<div><img src="cid:image001.png"><img src="cid:image002.png"><img src="cid:image003.png"><img src="cid:image004.png"></div>',
    "<div>NOTE: This email and any attachments contain information from the law firm of Lee &amp; Hayes, PC, that is confidential and/or subject to the attorney-client privilege.</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Steven Philbin", senderEmail: "steven.philbin@leehayes.com" });
  assert.match(peeled.visibleText, /non-infringement opinion letter/);
  assert.doesNotMatch(peeled.visibleText, /Patent Attorney/);
  assert.doesNotMatch(peeled.visibleText, /Connect with us/);
  assert.doesNotMatch(peeled.visibleHtml, /cid:image00/);
  assert.match(peeled.signature, /Patent Attorney/);
});

test("presentQuoted restores lines in a flattened Gmail quote", () => {
  const quoted = presentQuoted(
    "On Sat, Dec 5, 2026 at 5:19 PM Ryan Hagerty wrote: Yoooo how's it going? -- created with MySignature.io Ryan Hagerty BeetSaber phone: (509) 655-5401",
  );
  assert.match(quoted, /^On Sat, Dec 5, 2026 at 5:19 PM Ryan Hagerty wrote:\nYoooo how's it going\?/);
  assert.match(quoted, /\n\n--\n/);
  assert.match(quoted, /\nphone: \(509\) 655-5401$/);
});

test("presentQuoted keeps a Gmail quote and signature on their own lines", () => {
  const html = [
    '<div dir="ltr">I think it&#39;s working</div>',
    '<div class="gmail_quote"><div class="gmail_attr">On Sat, Dec 5, 2026 at 5:19 PM Ryan Hagerty &lt;<a href="mailto:rdhagerty@gmail.com">rdhagerty@gmail.com</a>&gt; wrote:<br></div>',
    '<blockquote class="gmail_quote">Yoooo how&#39;s it going?<br></blockquote></div>',
    '<span class="gmail_signature_prefix">-- </span><br>',
    '<div class="gmail_signature"><div>Ryan Hagerty</div><div>BeetSaber</div><div>phone: (509) 655-5401</div><div>email: ry2402@gmail.com</div></div>',
  ].join("");
  const quoted = presentQuoted("", html);
  assert.equal(
    quoted,
    [
      "On Sat, Dec 5, 2026 at 5:19 PM Ryan Hagerty <rdhagerty@gmail.com> wrote:",
      "Yoooo how's it going?",
      "",
      "--",
      "Ryan Hagerty",
      "BeetSaber",
      "phone: (509) 655-5401",
      "email: ry2402@gmail.com",
    ].join("\n"),
  );
});

test("an Outlook signature of job lines, offices, and a print footer is peeled", () => {
  const html = [
    "<div>My Director of Accounting is out until Monday. I will commit to get you funding on Monday morning.</div>",
    "<div>Warm Regards,</div>",
    "<div>Jeffrey D. Gatt</div>",
    "<div>Chief Financial Officer</div>",
    "<div>Evolution Parking &amp; Guest Services</div>",
    "<div>Corporate Office:</div>",
    "<div>4350 W. Cypress St., Ste 250</div>",
    "<div>Tampa, Florida 33607</div>",
    "<div>Mobile: (248) 752-7376</div>",
    "<div>www.EvolutionPGS.com</div>",
    "<div>We’re Hiring - Visit our Careers Page</div>",
    "<div>Please experience our Video at: https://vimeo.com/647381866</div>",
    "<div>Offices: Tampa Bay Area, Chicago, Miami, Houston, Atlanta</div>",
    "<div>Please consider the environment before printing this email.</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Jeff Gatt", senderEmail: "jgatt@evolutionpgs.com" });
  assert.match(peeled.visibleText, /funding on Monday morning/);
  assert.doesNotMatch(peeled.visibleText, /Warm Regards/);
  assert.doesNotMatch(peeled.visibleText, /Chief Financial Officer/);
  assert.doesNotMatch(peeled.visibleText, /752-7376/);
  assert.doesNotMatch(peeled.visibleText, /environment before printing/);
  assert.match(peeled.signature, /Chief Financial Officer/);
  assert.match(peeled.signature, /Warm Regards/);
});

test("a short sign-off above a disclaimer is peeled with the logo", () => {
  const html = [
    "<div>I appreciate your time and assistance with this. Looking forward to your feedback!</div>",
    "<div>Best,</div>",
    "<table><tr><td>Alberto&nbsp;Uribe</td><td><img src=\"https://cdn.example/logo.png\" alt=\"Coastal Construction\"></td></tr></table>",
    "<div>Estimator</div>",
    "<div>201 East Kennedy Blvd. Suite 450, Tampa, FL 33602</div>",
    "<div>t 813-393-4690</div>",
    "<div>c 814-400-1155</div>",
    "<div>Build Better Lives</div>",
    "<div>www.coastalconstruction.com</div>",
    "<div>Disclaimer</div>",
    "<div>This email and any files transmitted with it are confidential and intended solely for the addressee.</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Alberto Uribe", senderEmail: "alberto@coastalconstruction.com" });
  assert.match(peeled.visibleText, /Looking forward to your feedback/);
  assert.doesNotMatch(peeled.visibleText, /Best,/);
  assert.doesNotMatch(peeled.visibleText, /Estimator/);
  assert.doesNotMatch(peeled.visibleText, /813-393-4690/);
  assert.doesNotMatch(peeled.visibleText, /Disclaimer/);
  assert.doesNotMatch(peeled.visibleHtml, /<img/i);
  assert.match(peeled.signature, /Estimator/);
});

test("a message that is only a signature peels to an empty body", () => {
  const html = [
    "<div>Jack Kane</div>",
    "<div>SVP of Business Development and Client Solutions</div>",
    "<div>Evolution Parking &amp; Guest Services</div>",
    "<div>4350 W. Cypress St., Ste 250</div>",
    "<div>Tampa, Florida 33607</div>",
    "<div>Mobile: (860) 817-3134</div>",
    "<div>Office: (813) 553-5419</div>",
    "<div>www.EvolutionPGS.com</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Jack Kane", senderEmail: "jack@evolutionpgs.com" });
  assert.equal(peeled.visibleText, "");
  assert.equal(peeled.visibleHtml, "");
  assert.match(peeled.signature, /SVP of Business Development/);
  assert.match(peeled.signature, /817-3134/);
});

test("a Gmail-prefixed Outlook signature id peels the block and keeps the sign-off", () => {
  const html = [
    "<div>Cooper,</div>",
    "<div>I just became aware that you have started sending letters for Florida.</div>",
    "<div>Craig</div>",
    '<div id="m_-7684039153740874473Signature">',
    "<div>Craig Bagdon</div>",
    "<div>President</div>",
    "<div>c. 509-999-6313</div>",
    "<div>enforcementassociates.com</div>",
    '<div><img src="z8l-blob://local/seal.png" width="241" height="241"></div>',
    "<div>LEGAL DISCLAIMER: Enforcement Associates is a non-attorney industry advocate.</div>",
    "</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Craig Bagdon", senderEmail: "craig@enforcementassociates.com" });
  assert.match(peeled.visibleText, /legally prepared|sending letters for Florida/);
  assert.match(peeled.visibleText, /\nCraig$/m);
  assert.doesNotMatch(peeled.visibleText, /President/);
  assert.doesNotMatch(peeled.visibleText, /509-999-6313/);
  assert.doesNotMatch(peeled.visibleHtml, /seal\.png/);
  assert.match(peeled.signature, /Craig Bagdon/);
});

test("a paystand link before an Outlook signature stays in the message", () => {
  const html = [
    "<div>sorry, forgot to attach the updated invoice.</div>",
    '<div><a href="https://checkout-v5.paystand.com/invoice">Checkout · Paystand</a></div>',
    '<div id="Signature">',
    "<p><b>Upcoming PTO:</b></p>",
    "<div>Moiz Ali</div>",
    "<div>Vice President of Audit Operations | CCSK</div>",
    "<div>moiz.ali@prescientsecurity.com</div>",
    "<div>Mobile 1+(630)765-1968</div>",
    "</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Moiz Ali", senderEmail: "moiz.ali@prescientsecurity.com" });
  assert.match(peeled.visibleText, /forgot to attach the updated invoice/);
  assert.match(peeled.visibleText, /Checkout · Paystand/);
  assert.doesNotMatch(peeled.visibleText, /Upcoming PTO/);
  assert.doesNotMatch(peeled.visibleText, /765-1968/);
  assert.match(peeled.signature, /Moiz Ali/);
});

test("a one-line contact block peels off the sentence, and a shared link stays", () => {
  const signed = peelEmail(
    "Hey Steve! Are we still good to meet this morning? Ryan Hagerty Spot Parking Ryan@SpotParking.app (509) 828-5653",
    { senderName: "Ryan Hagerty", senderEmail: "ryan@spotparking.app" },
  );
  assert.match(signed.visibleText, /good to meet this morning/);
  assert.doesNotMatch(signed.visibleText, /828-5653/);
  assert.match(signed.signature, /Ryan Hagerty/);

  const link = peelEmail(
    "https://www.canva.com/design/DAGVj61gMuY/wXUNX1WXhpTwCrGBFN0hfw/view?utm_content=DAGVj61gMuY Ryan Hagerty Spot Parking Ryan@SpotParking.app (509) 828-5653",
    { senderName: "Ryan Hagerty", senderEmail: "ryan@spotparking.app" },
  );
  assert.match(link.visibleText, /canva\.com\/design/);
  assert.doesNotMatch(link.visibleText, /828-5653/);
});

test("a sentence above a sign-off stays, including a short fragment", () => {
  const heads = peelEmail(
    "Would love to hear how the year wrapped up.\nare heads down.\nBest,\nElla Steinhilber\nellas@volitioncapital.com\n(617) 555-0100",
    { senderName: "Ella Steinhilber", senderEmail: "ellas@volitioncapital.com" },
  );
  assert.match(heads.visibleText, /are heads down/);
  assert.doesNotMatch(heads.visibleText, /555-0100/);

  const reach = peelEmail(
    "Feel free to give me a call back, or let me know when is a better\ntime to reach you.\nVictor Ogden | Spectrum Equity | (M) 415.930.1507",
    { senderName: "Victor Ogden", senderEmail: "vogden@spectrumequity.com" },
  );
  assert.match(reach.visibleText, /time to reach you/);
  assert.doesNotMatch(reach.visibleText, /415\.930\.1507/);
});

test("a first name in a table does not cut the rest of the email", () => {
  const html = [
    "<div>The plan is below.</div>",
    "<table><tr><td>Owner</td><td>Action</td></tr>",
    "<tr><td>Michael</td><td>Send the sheets.</td></tr>",
    "<tr><td>Trystan</td><td>Take the sample to the founders.</td></tr></table>",
    "<h2>What we learned</h2>",
    "<p>The call covered the outage and the timeline.</p>",
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "Trystan Henry",
    senderEmail: "trystan@spotparking.com",
    knownSignature: "Trystan Henry, CPP PECP\nVP of Sales\n615-710-0260",
  });
  assert.match(peeled.visibleText, /Take the sample to the founders/);
  assert.match(peeled.visibleText, /What we learned/);
  assert.match(peeled.visibleText, /outage and the timeline/);
});

test("a sign-off above a Gmail signature block is peeled with the block", () => {
  const html = [
    "<div>Enjoy the holidays and I'll see you guys in the new year!</div>",
    "<div>Best,</div>",
    '<div class="gmail_signature"><div>Tiara Morales</div><div>Monitoring and Observability | Datadog</div></div>',
  ].join("");
  const peeled = peelEmail(html, { senderName: "Tiara Morales", senderEmail: "tiara@datadoghq.com" });
  assert.match(peeled.visibleText, /new year/);
  assert.doesNotMatch(peeled.visibleText, /Best,/);
  assert.doesNotMatch(peeled.visibleText, /Datadog/);
  assert.doesNotMatch(peeled.visibleHtml, /gmail_signature/);
  assert.match(peeled.signature, /Best,/);
  assert.match(peeled.signature, /Tiara Morales/);
});

test("a marked sign-off still peels when the contact block was already removed", () => {
  const peeled = peelEmail("<div>Enjoy the holidays.</div><div>Best,</div>", {
    senderName: "Tiara Morales",
    senderEmail: "tiara@datadoghq.com",
    knownSignature: "Best,\nTiara Morales\nDatadog",
  });
  assert.match(peeled.visibleText, /holidays/);
  assert.doesNotMatch(peeled.visibleText, /Best,/);
  assert.doesNotMatch(peeled.visibleHtml, /Best,/);
});

test("splitHtmlQuote keeps a leading Gmail spacer with the quoted block", () => {
  const html =
    "<div>Thanks, I will take a look.</div><br>" +
    '<div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Sun, Dec 20, 2026 at 5:04 PM Maya Chen wrote:<br></div>' +
    '<blockquote class="gmail_quote">Can you review the lot plan?</blockquote></div>';
  const split = splitHtmlQuote(html);
  assert.equal(htmlToText(split.visible).trim(), "Thanks, I will take a look.");
  assert.match(split.quoted, /^<br>/i);
  assert.match(split.quoted, /wrote:/);
});

test("peelEmail returns the remembered result for the same body and hints", () => {
  const body = "<div>Sounds good, see you then.</div><div>Thanks,<br>Maya</div>";
  const hints = { senderEmail: "maya@example.com", senderName: "Maya" };
  const first = peelEmail(body, hints);
  assert.equal(peelEmail(body, { ...hints }), first);
  assert.notEqual(peelEmail(body, { ...hints, peelSignature: false }), first);
  assert.notEqual(peelEmail(`${body} `, hints), first);
});
