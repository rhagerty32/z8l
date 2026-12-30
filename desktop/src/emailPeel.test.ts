import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, peelEmail, presentQuoted, splitHtmlQuote, splitPlainQuote } from "./emailPeel.ts";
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

test("a HubSpot sales email hides the signature card in the bubble", () => {
  const html = [
    "<div>Looking forward to helping you make the most of your SaaSworthy presence!</div>",
    '<div class="hs_signature"><p>Best,</p><p>Ron Holmes</p><p>Managing Growth Partnerships at SaaSworthy</p>',
    "<p>M: +1 (717) 400-6703</p><p>W: www.saasworthy.com</p></div>",
    "<div>--<br>Is this email not relevant to you? Click here</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Ron Holmes", senderEmail: "ron.holmes@saasworthy.com" });
  assert.match(peeled.visibleText, /SaaSworthy presence/);
  assert.doesNotMatch(peeled.visibleText, /Ron Holmes/);
  assert.doesNotMatch(peeled.visibleText, /400-6703/);
  assert.match(peeled.signature, /Ron Holmes/);
});

test("splitHtmlQuote keeps the newest Zendesk comment and quotes the earlier comments", () => {
  const html = [
    '<div>View your ticket</div>',
    '<table class="zd-liquid-comment"><tr><td><div class="zd-comment">Please refund the sales tax.</div>',
    '<div class="signature">Best regards,<br>Gianina<br>Short Code Operations</div></td></tr></table>',
    '<table class="zd-liquid-comment"><tr><td><div class="zd-comment">Thanks for following up.</div></td></tr></table>',
  ].join("");
  const split = splitHtmlQuote(html);
  assert.match(split.visible, /Please refund the sales tax/);
  assert.doesNotMatch(split.visible, /Thanks for following up/);
  assert.match(split.quoted, /Thanks for following up/);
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

test("a Gmail snippet quote without wrote still splits", () => {
  const peeled = peelEmail(
    "Hi Ryan, Btw, here's how that played out for OMMA, £500K of pipeline in four months: https://www.fortegrowth.co/case-studies/case-study---omma Alper On Mon, Dec 14, 2026 at 8:53 AM Alper Yurder",
    { senderName: "Alper Yurder", senderEmail: "alperyurder@fortegrowthhq.com" },
  );
  assert.match(peeled.visibleText, /pipeline in four months/);
  assert.doesNotMatch(peeled.visibleText, /On Mon, Dec 14/);
  assert.match(peeled.quotedText, /On Mon, Dec 14, 2026/);
});

test("HTML comment junk stays out of the bubble", () => {
  const peeled = peelEmail("<div>--&gt;</div><div>Thank you for contacting us.</div><div>Best regards,</div><div>Apple Developer Program Support</div>", {
    senderName: "Apple Support",
    senderEmail: "no-reply@apple.com",
  });
  assert.match(peeled.visibleText, /Thank you for contacting us/);
  assert.doesNotMatch(peeled.visibleText, /-->/);
  assert.match(peeled.signature, /Apple Developer Program Support/);
});

test("a Zendesk ticket footer stays out of the bubble", () => {
  const peeled = peelEmail(
    "<p>Your request has been opened, for your reference, this is ticket # 30787590</p><div>This email is a service from Twilio. Delivered by Zendesk.</div><span>[0WWE27-90M5K]</span>",
    { senderName: "Gianina Vicente (Twilio Support)", senderEmail: "support@twilio.zendesk.com" },
  );
  assert.match(peeled.visibleText, /ticket # 30787590/);
  assert.doesNotMatch(peeled.visibleText, /Delivered by Zendesk/);
  assert.doesNotMatch(peeled.visibleText, /0WWE27-90M5K/);
});

test("a repeated call to action does not cut the letter at the first copy", () => {
  const html = [
    "<div>Every Event Visualized</div>",
    "<div>Compare live sessions and violations against a prior-period overlay.</div>",
    "<div>Learn more ⟶</div>",
    "<div>Open Gates on the Plate</div>",
    "<div>Paid and permitted plates open the arm automatically.</div>",
    "<div>Learn more ⟶</div>",
    "<div>Empower your team</div>",
    "<div>Book a call today ⟶</div>",
    "<div>Spot Parking Inc., 6112 Park Ln, Salt Lake City, Utah 84118</div>",
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "Vicky Herron",
    senderEmail: "sales@spotparking.com",
    knownSignature: "Learn more ⟶\nEmpower your team\nBook a call today ⟶\nSpot Parking Inc., 6112 Park Ln, Salt Lake City, Utah 84118",
  });
  assert.match(peeled.visibleText, /Open Gates on the Plate/);
  assert.match(peeled.visibleText, /Paid and permitted plates/);
  assert.doesNotMatch(peeled.visibleText, /Empower your team/);
  assert.match(peeled.signature, /Empower your team/);
});

test("a logo alt in the signature does not leave a broken image tag in the bubble", () => {
  const html = [
    "<div>Your next renewal date is January 1, 2027.</div>",
    '<table><tr><td class="slack_logo_small_icon"><img height="45" src="https://a.slack-edge.com/logo.png" alt="slack logo"></td>',
    "<td>Our Blog | Unsubscribe</td></tr></table>",
    "<div>©2026 Slack Technologies, LLC</div>",
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "Slack",
    senderEmail: "no-reply@slack.com",
    knownSignature: "slack logo\nOur Blog | Unsubscribe\n©2026 Slack Technologies, LLC",
  });
  assert.match(peeled.visibleText, /renewal date is January 1, 2027/);
  assert.doesNotMatch(peeled.visibleText, /slack logo/);
  assert.doesNotMatch(peeled.visibleHtml, /slack logo/);
  assert.doesNotMatch(peeled.visibleHtml, /<img\b/i);
});

test("a signature needle inside a style block does not cut the letter", () => {
  const html = [
    "<html><head><title>Your X Subscription receipt</title><style>",
    "/* The SpaceXSI footer's rules, copied verbatim. */",
    ".px-base { padding-left: 25px; }",
    "</style></head><body>",
    "<div>You're now on Premium.</div>",
    "<div>You've moved from Ultra to Premium, as scheduled.</div>",
    "<div>SpaceXSI</div>",
    "<div>© 2026 SpaceX Super Intelligence LLC.</div>",
    "<div>800 W Cesar Chavez St., Austin, TX 78701, USA.</div>",
    "</body></html>",
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "X Subscription",
    senderEmail: "noreply@x.ai",
    knownSignature: "SpaceXSI\n© 2026 SpaceX Super Intelligence LLC\n800 W Cesar Chavez St., Austin, TX 78701, USA",
  });
  assert.match(peeled.visibleText, /You're now on Premium/);
  assert.match(peeled.visibleText, /moved from Ultra to Premium/);
  assert.doesNotMatch(peeled.visibleText, /padding-left/);
  assert.doesNotMatch(peeled.visibleText, /SpaceXSI/);
  assert.match(peeled.signature, /SpaceXSI/);
});

test("a postscript under the signature stays in the bubble", () => {
  const html = [
    "<div>If you like it, it's $89.</div>",
    '<div>Just reply "yes."</div>',
    "<div>Best wishes,</div>",
    "<div>Adam Rosen</div>",
    "<div>Co-founder</div>",
    "<div>HomepageReel</div>",
    "<div>PS - Every reply to this email puts a bowl of food in a shelter dog's dish.</div>",
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "Adam Rosen",
    senderEmail: "adam.r@geteocbase.com",
    knownSignature: "Best wishes,\nAdam Rosen\nCo-founder\nHomepageReel",
  });
  assert.match(peeled.visibleText, /Just reply "yes\."/);
  assert.match(peeled.visibleText, /shelter dog/);
  assert.match(peeled.visibleHtml, /shelter dog/);
  assert.doesNotMatch(peeled.visibleText, /Adam Rosen/);
});

test("a saved signature does not hide a quoted reply line above the card", () => {
  const html = [
    '<div style="font-size:14px">',
    "<div>Hi there Ryan,</div>",
    "<div><br /></div>",
    "<div>Final note: we are glad to make a lifelike presenter. If you like it, it's $89.</div>",
    "<div><br /></div>",
    '<div>Just reply "yes."</div>',
    "<div><br /></div>",
    "<div>Best wishes,</div>",
    "<div><br /></div>",
    "<div>Adam Rosen</div><div>Co-founder</div><div>HomepageReel</div>",
    "<div><br /></div>",
    "<div>PS - Every reply to this email puts a bowl of food in a shelter dog's dish.</div>",
    "</div>",
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "Adam Rosen",
    senderEmail: "adam.r@geteocbase.com",
    knownSignature: "Best wishes,\n\nAdam Rosen\nCo-founder\nHomepageReel",
  });
  assert.match(peeled.visibleText, /it's \$89/);
  assert.match(peeled.visibleText, /Just reply "yes\."/);
  assert.match(peeled.visibleHtml, /Just reply/);
  assert.doesNotMatch(peeled.visibleText, /Adam Rosen/);
  assert.match(peeled.signature, /Adam Rosen/);
});

test("a copyright entity still cuts the Wells Fargo card", () => {
  const html = [
    "<div>With appreciation this holiday season.</div>",
    "<div>At this special time of year, we simply want to say thank you.</div>",
    "<div>&copy; 2026 Wells Fargo Bank, N.A. Member FDIC. PDS-5096736</div>",
    "<div>Ryan C. Benson</div>",
    "<div>Executive Director | Technology Commercial Banking Group</div>",
    "<div>Wells Fargo | 299 South Main Street, 8th Floor | Salt Lake City, Utah 84111</div>",
    "<div>801.698.7200 | ryan.benson@wellsfargo.com</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Benson, Ryan", senderEmail: "ryan.benson@wellsfargo.com" });
  assert.match(peeled.visibleText, /holiday season/);
  assert.doesNotMatch(peeled.visibleText, /Ryan C\. Benson/);
  assert.doesNotMatch(peeled.visibleHtml, /Ryan C\. Benson/);
  assert.doesNotMatch(peeled.visibleHtml, /801\.698\.7200/);
});

test("a company name that repeats under the footer does not keep the card", () => {
  const html = [
    "<div>Question of the Week</div>",
    "<div>Can a nonexempt employee manage a small team?</div>",
    "<div>Answer from Kyle, PHR</div>",
    "<div>Mineral, Inc.</div>",
    "<div>13301 Galleria Circle, Building B, Suite 200, Bee Cave, TX 78738</div>",
    "<div>844.413.2468</div>",
    "<div>This email is intended for informational purposes only and does not constitute legal advice.</div>",
    "<div>Unsubscribe</div>",
    "<div>Mineral, Inc. is now part of Mitratech Holdings, Inc.</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Mineral", senderEmail: "noreply@trustmineral.com" });
  assert.match(peeled.visibleText, /nonexempt employee/);
  assert.match(peeled.visibleHtml, /nonexempt employee/);
  assert.doesNotMatch(peeled.visibleHtml, /Galleria Circle/);
  assert.doesNotMatch(peeled.visibleHtml, /844\.413\.2468/);
});

test("a Stripe account footer stays out of the bubble", () => {
  const html = [
    "<div>Decide how to respond by January 17, 2027.</div>",
    "<div>We're sorry you're facing this dispute, but we're here to help.</div>",
    "<div>Thank you,</div>",
    "<div>The Stripe team</div>",
    "<div>This email relates to your Spot Parking Stripe account.</div>",
    "<div>Account ID: acct_1Rjk3EK7Lss89Bwm</div>",
    "<div>Stripe, 354 Oyster Point Blvd, South San Francisco, CA 94080</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Stripe", senderEmail: "notifications@stripe.com" });
  assert.match(peeled.visibleText, /Decide how to respond/);
  assert.doesNotMatch(peeled.visibleHtml, /Oyster Point/);
  assert.doesNotMatch(peeled.visibleHtml, /acct_1Rjk3EK7Lss89Bwm/);
});

test("Outlook conditional comments keep the letter HTML", () => {
  const html = [
    "<!DOCTYPE html><html><head><title>Your X Subscription receipt</title></head><body>",
    "<!--[if mso]>",
    "<table><tr><td>",
    "<![endif]-->",
    "<div>You're now on Premium.</div>",
    "<div>You've moved from Ultra to Premium, as scheduled.</div>",
    "<!--[if mso]>",
    "</td></tr></table>",
    "<![endif]-->",
    "<div>SpaceXSI</div>",
    "<div>Download Cursor ·</div>",
    "<div>Download Grok Bot ·</div>",
    "<div>API Console ·</div>",
    "<div>Docs</div>",
    "<div>© 2026 SpaceX Super Intelligence LLC.</div>",
    "<div>800 W Cesar Chavez St., Austin, TX 78701, USA.</div>",
    "</body></html>",
  ].join("\n");
  const peeled = peelEmail(html, {
    senderName: "X Subscription",
    senderEmail: "noreply@x.ai",
    knownSignature: "SpaceXSI Team\n© 2026 SpaceX Super Intelligence LLC\n800 W Cesar Chavez St., Austin, TX 78701, USA",
  });
  assert.match(peeled.visibleText, /You're now on Premium/);
  assert.match(peeled.visibleHtml, /You're now on Premium/);
  assert.match(peeled.visibleHtml, /<!\[endif\]-->/);
  assert.doesNotMatch(peeled.visibleText, /SpaceXSI/);
  assert.doesNotMatch(peeled.visibleHtml, /Cesar Chavez/);
});

test("peelEmail returns the remembered result for the same body and hints", () => {
  const body = "<div>Sounds good, see you then.</div><div>Thanks,<br>Maya</div>";
  const hints = { senderEmail: "maya@example.com", senderName: "Maya" };
  const first = peelEmail(body, hints);
  assert.equal(peelEmail(body, { ...hints }), first);
  assert.notEqual(peelEmail(body, { ...hints, peelSignature: false }), first);
  assert.notEqual(peelEmail(`${body} `, hints), first);
});

test("htmlToText keeps a wrapped mailto sentence on one line and splits table cells", () => {
  const sentence = htmlToText(
    `<p>Please look for that from my <a href="mailto:jlee@example.com">\njlee@example.com</a> email.</p>`,
  );
  assert.match(sentence, /from my jlee@example\.com email/);
  assert.doesNotMatch(sentence, /from my\s*\n/);

  const cells = htmlToText(
    "<table><tr><th>SIM Number</th><th>Data Plan</th></tr><tr><td>89148000000000000000</td><td>Example Plan</td></tr></table>",
  );
  assert.match(cells, /SIM Number\s*\n\s*Data Plan/);
  assert.match(cells, /89148000000000000000\s*\n\s*Example Plan/);
  assert.doesNotMatch(htmlToText("<!--[if mso]><o:PixelsPerInch>96</o:PixelsPerInch><![endif]-->Hi"), /96/);
});

test("an email address inside a sentence is not peeled as a signature", () => {
  const html = [
    '<p class="MsoNormal">Alex,</p>',
    '<p class="MsoNormal">Please look for that from my <a href="mailto:jlee@example.com">',
    "jlee@example.com</a> email.</p>",
    '<p class="MsoNormal">Thank you,</p>',
    '<p class="MsoNormal">Jordan</p>',
    '<p class="MsoNormal">Example Arbitration Administrator</p>',
  ].join("");
  const peeled = peelEmail(html, {
    senderName: "Jordan B",
    senderEmail: "jordan@example-arb.com",
    knownSignature: "Thank you,\n\n\nJordan Bagdon\n\nExample Arbitration Administrator",
  });
  assert.match(peeled.visibleText, /from my jlee@example\.com email/);
  assert.match(peeled.visibleHtml, /jlee@example\.com/);
  assert.doesNotMatch(peeled.signature, /jlee@example\.com/);
  assert.match(peeled.signature, /Thank you/);
  assert.match(peeled.signature, /Jordan/);
});

test("a plaintext reply after a leading On-wrote quote keeps only the new text", () => {
  const plain = [
    "On 2026-12-24 11:30, Jordan Lee wrote:",
    "> Hi Sam, here is the parking software guide we published.",
    "> Happy to take a look at a listing if it is a fit.",
    "",
    "Hi Jordan,",
    "Thanks for sending this over. I will review the guide this week.",
  ].join("\n");
  const split = splitPlainQuote(plain);
  assert.match(split.visible, /Hi Jordan/);
  assert.match(split.visible, /review the guide/);
  assert.doesNotMatch(split.visible, /^On 2026-12-24/);
  assert.doesNotMatch(split.visible, /> Hi Sam/);
  assert.match(split.quoted, /On 2026-12-24 11:30, Jordan Lee wrote:/);
  assert.match(split.quoted, /> Hi Sam/);

  const peeled = peelEmail(plain, { senderName: "Sam Ortiz", senderEmail: "sam@northline.test" });
  assert.match(peeled.visibleText, /Hi Jordan/);
  assert.doesNotMatch(peeled.visibleText, /wrote:/);
  assert.match(peeled.quotedText, /parking software guide/);
});

test("a quote-only plaintext part is not dropped when there is no reply after it", () => {
  const plain = ["On 2026-12-24 11:30, Jordan Lee wrote:", "> Can you send the deck?"].join("\n");
  const split = splitPlainQuote(plain);
  assert.match(split.visible, /On 2026-12-24/);
  assert.equal(split.quoted, "");
});

test("a HubSpot zero-margin Thanks peels with the card, not as a paragraph", () => {
  const html = [
    '<div dir="ltr">',
    '<p style="margin:0px;">Hi Jordan, the integration is on the roadmap for Q2.</p>',
    '<p style="margin:0px;">Thanks,</p>',
    "</div>",
  ].join("");
  const peeled = peelEmail(html, { senderName: "Alex Rivera", senderEmail: "alex@payarc.test" });
  assert.match(peeled.visibleText, /integration is on the roadmap/);
  assert.doesNotMatch(peeled.visibleText, /Thanks,/);
  assert.match(peeled.signature, /Thanks,/);
});

test("a real paragraph margin still keeps Thank you in the letter", () => {
  const html = [
    "<div>Could you update the invoice?</div>",
    '<div style="margin-top: 1em; margin-bottom: 1em">Thank you!</div>',
    '<div id="Signature"><p>Alex Rivera</p><p>Project Manager</p><p>Mobile: (773) 555-0100</p></div>',
  ].join("");
  const peeled = peelEmail(html, { senderName: "Alex Rivera", senderEmail: "alex@northline.test" });
  assert.match(peeled.visibleText, /Could you update the invoice/);
  assert.match(peeled.visibleText, /Thank you!/);
  assert.doesNotMatch(peeled.visibleText, /555-0100/);
});

function outlookWebsiteCard(bodyHtml: string): string {
  return [
    "<div class=\"WordSection1\">",
    bodyHtml,
    "<p>Warm Regards,</p>",
    "<table class=\"MsoNormalTable\" border=\"0\">",
    "<tr><td>",
    "<p><b>Jordan D. Lee</b></p>",
    "<p><b>Chief Financial Officer</b></p>",
    "<p>Example Parking &amp; Guest Services</p>",
    "<p>Corporate Office:</p>",
    "<p>100 Main St., Ste 250</p>",
    "<p>Tampa, Florida 33607</p>",
    "<p>Mobile: (555) 010-7376</p>",
    "<p>Office: (555) 010-5650</p>",
    '<p><a href="http://www.exampleparking.test/">www.ExampleParking.test</a></p>',
    '<p><a href="https://exampleparking.test/careers/">We’re Hiring - Visit our Careers Page</a></p>',
    '<p><img alt="Logo, company name Description automatically generated" width="207" height="146" src="https://cdn.example.test/logo.png"></p>',
    "</td></tr></table>",
    "<p><b>Please experience our Video at: https://vimeo.com/123456789</b></p>",
    "<p><b>Offices: Tampa Bay Area, Chicago, Miami, Houston, Atlanta</b></p>",
    "<p>Please consider the environment before printing this email.</p>",
    "</div>",
  ].join("");
}

test("a short Outlook reply keeps the code and peels the website contact card", () => {
  const peeled = peelEmail(outlookWebsiteCard("<p>6613</p>"), {
    senderName: "Jordan Lee",
    senderEmail: "jlee@exampleparking.test",
  });
  assert.equal(peeled.visibleText.trim(), "6613");
  assert.doesNotMatch(peeled.visibleHtml, /Warm Regards/);
  assert.doesNotMatch(peeled.visibleHtml, /Chief Financial Officer/);
  assert.doesNotMatch(peeled.visibleHtml, /vimeo/);
  assert.doesNotMatch(peeled.visibleHtml, /<img/i);
  assert.match(peeled.signature, /Warm Regards/);
  assert.match(peeled.signature, /Chief Financial Officer/);
});

test("an Outlook EIN reply keeps the company name and peels the card", () => {
  const html = outlookWebsiteCard("<p>Example Parking &amp; Guest Services LLC</p><p>12-345XXXX</p>");
  const peeled = peelEmail(html, {
    senderName: "Jordan Lee",
    senderEmail: "jlee@exampleparking.test",
  });
  assert.match(peeled.visibleText, /Example Parking & Guest Services LLC/);
  assert.match(peeled.visibleText, /12-345XXXX/);
  assert.doesNotMatch(peeled.visibleText, /Warm Regards/);
  assert.doesNotMatch(peeled.visibleText, /Chief Financial Officer/);
  assert.doesNotMatch(peeled.visibleText, /010-7376/);
  assert.match(peeled.signature, /Jordan D\. Lee/);
});
