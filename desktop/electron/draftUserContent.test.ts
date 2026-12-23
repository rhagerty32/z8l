import assert from "node:assert/strict";
import test from "node:test";
import {
  BLANK_GMAIL_DRAFT_ERROR,
  composeDraftShouldSync,
  draftHasUserContent,
  gmailDraftPayloadHasUserContent,
  isBlankGmailDraftError,
  replyDraftShouldSync,
} from "./draftUserContent.js";

const REPLY_SIG = "—\nSent from z8l on iPhone";
const NEW_SIG = "—\nThanks, Ryan Hagerty Founder · Spot Parking";
const SIGNATURES = [REPLY_SIG, NEW_SIG, "Sent from z8l on iPhone", "Thanks, Ryan Hagerty Founder · Spot Parking"];

const SIGNED_REPLY_HTML = `<div><br></div>
<div class="gmail_signature" id="z8l-signature" data-smartmail="gmail_signature">
<table><tr><td>Sent from z8l on iPhone</td></tr></table>
</div>`;

const SIGNED_NEW_HTML = `<div><br></div>
<div class="gmail_signature" id="z8l-signature" data-smartmail="gmail_signature">
<table><tr><td><b>Ryan Hagerty</b></td></tr><tr><td>Founder · Spot Parking</td></tr></table>
</div>`;

test("opening a thread or reply box without typing creates 0 Gmail drafts", () => {
  assert.equal(replyDraftShouldSync("", 0, SIGNATURES), false);
  assert.equal(replyDraftShouldSync("<br>", 0, SIGNATURES), false);
  assert.equal(replyDraftShouldSync("<div><br></div>", 0, SIGNATURES), false);
  assert.equal(replyDraftShouldSync("<p></p>", 0, SIGNATURES), false);
  assert.equal(replyDraftShouldSync("<p>&nbsp;</p>", 0, SIGNATURES), false);
});

test("opening a new-message composer with a signature and optional pre-filled To creates 0 Gmail drafts", () => {
  assert.equal(
    composeDraftShouldSync(
      { to: "alex@example.com", subject: "", body: SIGNED_NEW_HTML, attachments: [] },
      SIGNATURES,
    ),
    false,
  );
  assert.equal(
    composeDraftShouldSync({ to: "", subject: "Re: Sheet check", body: NEW_SIG, attachments: [] }, SIGNATURES),
    false,
  );
  assert.equal(
    composeDraftShouldSync({ to: "alex@example.com", subject: "", body: "", attachments: [] }, SIGNATURES),
    false,
  );
});

test("signature-only HTML and plain-text bodies are empty", () => {
  assert.equal(draftHasUserContent(SIGNED_REPLY_HTML, SIGNATURES), false);
  assert.equal(draftHasUserContent(SIGNED_NEW_HTML, SIGNATURES), false);
  assert.equal(draftHasUserContent(REPLY_SIG, SIGNATURES), false);
  assert.equal(draftHasUserContent(NEW_SIG, SIGNATURES), false);
  assert.equal(draftHasUserContent(`<div>${REPLY_SIG.replace("\n", "<br>")}</div>`, SIGNATURES), false);
  assert.equal(draftHasUserContent("<div><br></div><div>&nbsp;</div>", SIGNATURES), false);
});

test("typed body text still counts after the signature is stripped", () => {
  assert.equal(draftHasUserContent(`<p>Can you check the sheet?</p>${SIGNED_REPLY_HTML}`, SIGNATURES), true);
  assert.equal(draftHasUserContent(`Hello\n\n${NEW_SIG}`, SIGNATURES), true);
  assert.equal(draftHasUserContent('<p>See attached</p><img src="cid:photo">', SIGNATURES), true);
});

test("typing real content creates or updates 1 draft; clearing content does not sync a blank draft", () => {
  assert.equal(replyDraftShouldSync("<p>On it</p>", 0, SIGNATURES), true);
  assert.equal(replyDraftShouldSync(SIGNED_REPLY_HTML, 0, SIGNATURES), false);
  assert.equal(replyDraftShouldSync("", 1, SIGNATURES), true);
  assert.equal(
    composeDraftShouldSync({ to: "alex@example.com", subject: "Hello", body: "<p>Hi</p>", attachments: [] }, SIGNATURES),
    true,
  );
  assert.equal(
    composeDraftShouldSync(
      { to: "alex@example.com", subject: "Hello", body: SIGNED_NEW_HTML, attachments: [] },
      SIGNATURES,
    ),
    false,
  );
});

test("main-process guard rejects a signature-only Gmail draft during bulk or background sync", () => {
  assert.equal(
    gmailDraftPayloadHasUserContent({ text: REPLY_SIG, html: SIGNED_REPLY_HTML, attachments: [] }, SIGNATURES),
    false,
  );
  assert.equal(
    gmailDraftPayloadHasUserContent({ text: " ", html: undefined, attachments: [] }, SIGNATURES),
    false,
  );
  assert.equal(
    gmailDraftPayloadHasUserContent({ text: NEW_SIG, html: SIGNED_NEW_HTML, attachments: [] }, SIGNATURES),
    false,
  );
  assert.equal(
    gmailDraftPayloadHasUserContent({ text: "Thanks, I will look.", html: "<p>Thanks, I will look.</p>", attachments: [] }, SIGNATURES),
    true,
  );
  assert.equal(
    gmailDraftPayloadHasUserContent({ text: " ", attachments: [{ filename: "sheet.pdf" }] }, SIGNATURES),
    true,
  );
  assert.equal(isBlankGmailDraftError(new Error(BLANK_GMAIL_DRAFT_ERROR)), true);
  assert.equal(isBlankGmailDraftError(new Error("network")), false);
});

test("the built-in iPhone signature is blank even when no Mac signatures are passed", () => {
  assert.equal(draftHasUserContent("— Sent from z8l on iPhone"), false);
  assert.equal(draftHasUserContent("—\nSent from z8l on iPhone"), false);
  assert.equal(draftHasUserContent("Sent from z8l on iPhone"), false);
  assert.equal(draftHasUserContent("<div>— Sent from z8l on iPhone</div>"), false);
  assert.equal(replyDraftShouldSync("— Sent from z8l on iPhone", 0), false);
  assert.equal(gmailDraftPayloadHasUserContent({ text: "— Sent from z8l on iPhone", attachments: [] }), false);
  assert.equal(draftHasUserContent("<p>On it</p><div>— Sent from z8l on iPhone</div>"), true);
});

test("a user-typed subject without a body does not count as Gmail draft content", () => {
  assert.equal(
    composeDraftShouldSync({ to: "", subject: "Notes for later", body: "", attachments: [] }, SIGNATURES),
    false,
  );
});
