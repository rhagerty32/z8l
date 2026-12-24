import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { messageBubbleHtml, messageBubblePlain } from "./emailHtml.ts";
import { captureParserFlagSnapshot, senderDomainFrom } from "./parserFlagCapture.ts";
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
