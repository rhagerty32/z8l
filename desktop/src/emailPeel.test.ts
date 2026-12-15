import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, peelEmail, presentQuoted } from "./emailPeel.ts";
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

test("peelEmail returns the remembered result for the same body and hints", () => {
  const body = "<div>Sounds good, see you then.</div><div>Thanks,<br>Maya</div>";
  const hints = { senderEmail: "maya@example.com", senderName: "Maya" };
  const first = peelEmail(body, hints);
  assert.equal(peelEmail(body, { ...hints }), first);
  assert.notEqual(peelEmail(body, { ...hints, peelSignature: false }), first);
  assert.notEqual(peelEmail(`${body} `, hints), first);
});
