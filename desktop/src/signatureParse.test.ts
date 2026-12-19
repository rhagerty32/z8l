import assert from "node:assert/strict";
import test from "node:test";
import { cutSignatureText, parseProfile, peelHtmlSignature, peelPlainSignature, signatureScore } from "../electron/signatureParse.ts";

const ella = { senderName: "Ella Steinhilber", senderEmail: "ellas@volitioncapital.com" };

test("a lone street line stays in the message", () => {
  const peeled = peelPlainSignature("Can you send the deck tomorrow morning?\nMeet at 12 Main St", ella);
  assert.equal(peeled.signature, "");
  assert.match(peeled.body, /12 Main St/);
});

test("a closing and a full name peel", () => {
  const peeled = peelPlainSignature("Sounds good.\nThanks,\nElla Steinhilber", ella);
  assert.match(peeled.signature, /Ella Steinhilber/);
  assert.match(peeled.body, /Sounds good/);
  assert.equal(signatureScore("Thanks,\nElla Steinhilber", ella.senderName, ella.senderEmail).pass, true);
});

test("a long signature after an early -- peels when the tail scores", () => {
  const body = ["Here is the note with enough text.", "Second line of the note.", "Third line of the note.", "--"];
  const signature = ["Ella Steinhilber", "Partner", "ellas@volitioncapital.com", "(617) 555-0100", "12 Main St, Boston, MA 02110", "Volition Capital", "Boston", "More office detail", "Even more office detail"];
  const peeled = peelPlainSignature([...body, ...signature].join("\n"), ella);
  assert.match(peeled.signature, /555-0100/);
  assert.doesNotMatch(peeled.body, /555-0100/);
});

test("a saved signature pulls a new title and leaves a postscript", () => {
  const known = "Ella Steinhilber\nellas@volitioncapital.com\n(617) 555-0100";
  const text = [
    "See you Monday.",
    "Thanks,",
    "Director",
    "Ella Steinhilber",
    "ellas@volitioncapital.com",
    "(617) 555-0100",
    "",
    "P.S. I attached the model.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { ...ella, knownSignature: known });
  assert.match(peeled.signature, /Director/);
  assert.match(peeled.signature, /555-0100/);
  assert.match(peeled.body, /See you Monday/);
  assert.match(peeled.body, /attached the model/);
  assert.doesNotMatch(peeled.signature, /attached the model/);
});

test("a review notice with a hidden preheader stays in the message", () => {
  const html = [
    '<div style="display:none;max-height:0;overflow:hidden;">No action needed — this sends automatically at 5:44 PM MT (in 1 hour).</div>',
    '<table role="presentation"><tr><td>Review Window</td></tr>',
    "<tr><td>No action needed</td></tr>",
    "<tr><td>Hey Bob, a question about citations.</td></tr>",
    '<tr><td><a href="mailto:bwebster@parkpliant.com">bwebster@parkpliant.com</a></td></tr></table>',
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Cayson Howard", senderEmail: "cayson@spotparking.com" });
  assert.equal(peeled.signature, "");
  assert.match(peeled.visible, /Hey Bob/);
  assert.match(peeled.visible, /Review Window/);
});

test("a contact table with mailto and tel peels", () => {
  const html = [
    "<div>See you then, thanks for the time.</div>",
    "<table><tr><td>Ella Steinhilber</td></tr>",
    '<tr><td><a href="mailto:ellas@volitioncapital.com">ellas@volitioncapital.com</a></td></tr>',
    '<tr><td><a href="tel:+16175550100">(617) 555-0100</a></td></tr></table>',
  ].join("");
  const peeled = peelHtmlSignature(html, ella);
  assert.match(peeled.signature, /tel:/);
  assert.doesNotMatch(peeled.visible, /555-0100/);
});

test("an exact signature hides only the lines that remain saved", () => {
  const html = [
    "<div>Enjoy the holidays.</div>",
    "<div>Best,</div>",
    '<div class="gmail_signature"><div>Tiara Morales</div><div>Meet with me!</div></div>',
  ].join("");
  const peeled = peelHtmlSignature(html, { exactSignature: true, knownSignature: "Tiara Morales" });
  assert.match(peeled.visible, /Enjoy the holidays/);
  assert.match(peeled.visible, /Best,/);
  assert.match(peeled.visible, /Meet with me!/);
  assert.doesNotMatch(peeled.visible, /Tiara Morales/);
});

test("cutSignatureText removes the highlighted slice", () => {
  const source = "Best,\nTiara Morales\nMeet with me!";
  assert.equal(cutSignatureText(source, source.indexOf("Meet"), source.indexOf("Meet") + "Meet with me!".length), "Best,\nTiara Morales");
});

test("blank lines do not split a contact card", () => {
  const text = ["See you then.", "", "Ella Steinhilber", "", "Partner", "", "ellas@volitioncapital.com", "", "(617) 555-0100"].join("\n");
  const peeled = peelPlainSignature(text, ella);
  assert.match(peeled.signature, /Ella Steinhilber/);
  assert.match(peeled.signature, /Partner/);
  assert.match(peeled.signature, /555-0100/);
  assert.doesNotMatch(peeled.signature, /See you then/);
});

test("a postscript stays in the message", () => {
  const text = ["Down to chat?", "Renat Gabitov", "Founder, CEO @ Represent", "600 Congress Ave, Austin, TX 78701", "P.S. Watch this."].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Renat Gabitov", senderEmail: "renat@reachrepresentstudio.com" });
  assert.match(peeled.body, /Down to chat/);
  assert.match(peeled.body, /P\.S\. Watch this/);
  assert.match(peeled.signature, /Renat Gabitov/);
  assert.doesNotMatch(peeled.signature, /P\.S\./);
});

test("stripe help links stay above the team sign-off", () => {
  const text = [
    "Learn more about disputes and how to prevent them by reviewing our docs and other support resources:",
    "How to prevent disputes",
    "Lifecycle of a dispute",
    "Common dispute questions",
    "If you think you've received this email in error, please contact us.",
    "— The Stripe team",
    "This email relates to your Spot Parking Stripe account.",
    "Account ID: acct_1Rjk3EK7Lss89Bwm",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Stripe", senderEmail: "notifications@stripe.com" });
  assert.match(peeled.body, /How to prevent disputes/);
  assert.match(peeled.body, /Lifecycle of a dispute/);
  assert.match(peeled.body, /Common dispute questions/);
  assert.match(peeled.signature, /The Stripe team/);
  assert.doesNotMatch(peeled.signature, /How to prevent/);
});

test("a copyright and a street without a person stay in the message", () => {
  const text = ["See more notes in the app.", "© 2026 Substack Inc.", "548 Market Street PMB 72296, San Francisco, CA 94104", "Unsubscribe"].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Substack", senderEmail: "no-reply@substack.com" });
  assert.equal(peeled.signature, "");
  assert.match(peeled.body, /Market Street/);
});

test("Best Regards peels the card and the confidentiality notice", () => {
  const text = [
    "Sorry for the late reply.",
    "Best Regards",
    "Dhari Al Zayed",
    "CEO",
    "Email: dhari@getpass.me",
    "The information contained in this communication is confidential.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Dhari", senderEmail: "dhari@getpass.me" });
  assert.match(peeled.body, /late reply/);
  assert.match(peeled.signature, /Best Regards/);
  assert.match(peeled.signature, /Dhari Al Zayed/);
  assert.match(peeled.signature, /confidential/);
});

test("Acme Partners is a company, Suite 400 is an address, and both phones are kept", () => {
  const profile = parseProfile(
    ["Ella Steinhilber", "Acme Partners", "Suite 400", "Mobile: (617) 555-0100", "Office: (617) 555-0199"].join("\n"),
    "Ella Steinhilber",
    "ellas@volitioncapital.com",
  );
  assert.equal(profile.company, "Acme Partners");
  assert.equal(profile.title, "");
  assert.match(profile.address, /Suite 400/);
  assert.equal(profile.phone, "(617) 555-0100");
  assert.deepEqual(profile.phones, ["(617) 555-0100", "(617) 555-0199"]);
});
