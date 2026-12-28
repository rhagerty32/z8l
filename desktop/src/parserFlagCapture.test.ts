import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { forwardedNotesForMessage, messageBubbleHtml, messageBubblePlain } from "./emailHtml.ts";
import { captureForwardedParserFlagSnapshot, captureParserFlagSnapshot, senderDomainFrom } from "./parserFlagCapture.ts";
import type { Message } from "./types.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
});

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "m1",
    conversationID: "t1",
    from: "jane@acme.com",
    sentAt: "2026-12-24T03:00:00.000Z",
    body: "Hello\n--\nJane",
    recipientEmails: [],
    attachments: [],
    ...overrides,
  };
}

test("senderDomainFrom reads bare, angled, and empty From values", () => {
  assert.equal(senderDomainFrom("jane@acme.com"), "acme.com");
  assert.equal(senderDomainFrom("Jane <jane@mail.acme.com>"), "mail.acme.com");
  assert.equal(senderDomainFrom("not-mail"), null);
  assert.equal(senderDomainFrom(""), null);
});

test("captureParserFlagSnapshot freezes bodies, hints, and parsed_html from the bubble render", () => {
  const msg = message({
    fromName: "Jane Doe",
    gmailMessageID: "18abc",
    rfcMessageID: "<id@mail.example>",
    rawHtmlBody: "<p>Hello</p><div class='gmail_quote'>old</div>",
    htmlBody: "<p>Hello</p>",
    quotedBody: "> old",
    signatureBody: "--\nJane",
    listId: "team.acme.com",
    unsubscribe: { oneClick: true, https: "https://acme.com/unsub" },
  });
  const hints = { hideSignature: true, senderName: "Jane Doe", knownSignature: "--\nJane", exactSignature: true };
  const snap = captureParserFlagSnapshot({
    message: msg,
    bubbleMessage: msg,
    subject: "Re: invoices",
    hints,
    isRichLayout: true,
    hasSmartCard: true,
    hasInvite: false,
  });
  assert.equal(snap.gmail_message_id, "18abc");
  assert.equal(snap.rfc_message_id, "<id@mail.example>");
  assert.equal(snap.sender_domain, "acme.com");
  assert.equal(snap.subject, "Re: invoices");
  assert.equal(snap.raw_html, msg.rawHtmlBody);
  assert.equal(snap.plain_text, msg.body);
  assert.equal(snap.quoted_body, "> old");
  assert.equal(snap.signature_body, "--\nJane");
  assert.equal(snap.parsed_html, messageBubbleHtml(msg, hints) || null);
  assert.equal(snap.parsed_meta.isRichLayout, true);
  assert.equal(snap.parsed_meta.from, "jane@acme.com");
  assert.equal(snap.parsed_meta.fromName, "Jane Doe");
  assert.equal(snap.parsed_meta.listId, "team.acme.com");
  assert.equal(snap.parsed_meta.threadId, "t1");
  assert.equal(snap.parsed_meta.hasSmartCard, true);
  assert.equal(snap.parsed_meta.hasInvite, false);
  assert.deepEqual(snap.parsed_meta.unsubscribe, msg.unsubscribe);
  assert.deepEqual(snap.hints, hints);
});

test("plainFallback is true when the bubble has no HTML and falls back to peeled text", () => {
  const msg = message({ body: "Just text\n--\nJane", rawHtmlBody: undefined, htmlBody: undefined });
  const hints = { hideSignature: true, senderName: "Jane" };
  const snap = captureParserFlagSnapshot({
    message: msg,
    bubbleMessage: msg,
    hints,
    isRichLayout: false,
    hasSmartCard: false,
    hasInvite: false,
  });
  assert.equal(snap.parsed_html, messageBubbleHtml(msg, hints) || null);
  assert.equal(Boolean(messageBubblePlain(msg, hints)), true);
  assert.equal(snap.parsed_meta.plainFallback, !messageBubbleHtml(msg, hints) && Boolean(messageBubblePlain(msg, hints)));
});

/** Made-up Gmail forward: wrapper note + extracted letter. */
function sampleForwardRaw() {
  return (
    `<div>Can you look at this one?</div>` +
    `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>` +
    `From: <strong>Casey Quinn</strong> &lt;casey@northline.test&gt;<br>` +
    `Date: Mon, Dec 14, 2026 at 1:47 PM<br>` +
    `Subject: Lot cameras<br>` +
    `To: ops@harborline.test<br></div>` +
    `<div>Hello from the north lot.</div></div>`
  );
}

test("flagging a wrapping forwarded message stores raw HTML plus the extracted letter", () => {
  const raw = sampleForwardRaw();
  const msg = message({
    from: "ops@harborline.test",
    fromName: "Harborline Ops",
    gmailMessageID: "18fwdwrap",
    rfcMessageID: "<fwd@harborline.test>",
    body: "Can you look at this one?",
    rawHtmlBody: raw,
    htmlBody: raw,
  });
  const hints = { hideSignature: true, senderName: "Harborline Ops" };
  const snap = captureParserFlagSnapshot({
    message: msg,
    bubbleMessage: msg,
    subject: "Fwd: Lot cameras",
    hints,
    isRichLayout: false,
    hasSmartCard: false,
    hasInvite: false,
  });
  const notes = forwardedNotesForMessage(msg);
  assert.equal(notes.length, 1);
  assert.equal(snap.raw_html, raw);
  assert.match(snap.parsed_html ?? "", /Can you look at this one/);
  assert.match(snap.parsed_html ?? "", /Hello from the north lot/);
  assert.equal(snap.parsed_meta.forwarded, true);
  assert.equal(snap.parsed_meta.forwardedIndex, undefined);
  assert.equal(snap.sender_domain, "harborline.test");
  assert.doesNotMatch(messageBubbleHtml(msg, hints), /Hello from the north lot/);
});

test("flagging a forwarded letter snapshot uses the wrapping raw HTML and the note's parsed HTML", () => {
  const raw = sampleForwardRaw();
  const source = message({
    from: "ops@harborline.test",
    fromName: "Harborline Ops",
    gmailMessageID: "18fwdwrap",
    rfcMessageID: "<fwd@harborline.test>",
    body: "Can you look at this one?",
    rawHtmlBody: raw,
    htmlBody: raw,
    quotedBody: "> Hello from the north lot.",
    signatureBody: "--\nOps",
  });
  const notes = forwardedNotesForMessage(source);
  assert.equal(notes.length, 1);
  const note = notes[0]!;
  const snap = captureForwardedParserFlagSnapshot({
    source,
    note,
    noteIndex: 0,
  });
  assert.equal(snap.gmail_message_id, "18fwdwrap");
  assert.equal(snap.rfc_message_id, "<fwd@harborline.test>");
  assert.equal(snap.sender_domain, "northline.test");
  assert.equal(snap.subject, "Lot cameras");
  assert.equal(snap.raw_html, raw);
  assert.equal(snap.parsed_html, note.html);
  assert.match(snap.parsed_html ?? "", /Hello from the north lot/);
  assert.doesNotMatch(snap.parsed_html ?? "", /Can you look at this one/);
  assert.equal(snap.quoted_body, "> Hello from the north lot.");
  assert.equal(snap.signature_body, "--\nOps");
  assert.equal(snap.parsed_meta.forwarded, true);
  assert.equal(snap.parsed_meta.forwardedIndex, 0);
  assert.equal(snap.parsed_meta.from, "casey@northline.test");
  assert.equal(snap.parsed_meta.fromName, "Casey Quinn");
  assert.equal(snap.parsed_meta.threadId, "t1");
  assert.equal(snap.hints.hideSignature, true);
  assert.equal(snap.hints.senderName, "Casey Quinn");
  assert.match(snap.plain_text ?? "", /Hello from the north lot/);
});

test("a chain of forwarded letters flags the picked note without dropping the wrapping raw HTML", () => {
  const raw = [
    `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>` +
      `From: <strong>Riley Chen</strong> &lt;riley@northline.test&gt;<br>` +
      `Date: December 16, 2026 at 6:12 PM<br>` +
      `Subject: Fwd: Gate<br>` +
      `To: sam@harborline.test<br></div>` +
      `<div>Please check the north gate.</div></div>`,
    `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>` +
      `From: <strong>Sam Ortiz</strong> &lt;sam@harborline.test&gt;<br>` +
      `Date: December 16, 2026 at 6:13 PM<br>` +
      `Subject: Fwd: Gate<br>` +
      `To: riley@northline.test<br></div>` +
      `<div>On it after lunch.</div></div>`,
  ].join("");
  const source = message({
    from: "ops@harborline.test",
    gmailMessageID: "18fwdchain",
    rawHtmlBody: raw,
  });
  const notes = forwardedNotesForMessage(source);
  assert.equal(notes.length, 2);
  const snap = captureForwardedParserFlagSnapshot({
    source,
    note: notes[1]!,
    noteIndex: 1,
  });
  assert.equal(snap.raw_html, raw);
  assert.equal(snap.parsed_html, notes[1]!.html);
  assert.match(snap.parsed_html ?? "", /On it after lunch/);
  assert.doesNotMatch(snap.parsed_html ?? "", /Please check the north gate/);
  assert.equal(snap.parsed_meta.forwardedIndex, 1);
  assert.equal(snap.sender_domain, "harborline.test");
  assert.equal(snap.parsed_meta.from, "sam@harborline.test");
});
