import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { emailHtmlForBubble, messageBubbleHtml } from "./emailHtml.ts";
import { htmlToText, peelEmail, splitHtmlQuote, splitPlainQuote } from "./emailPeel.ts";
import { mentionChipHtml } from "./mentions.ts";
import {
  buildReplyQuote,
  gmailQuoteDate,
  outgoingReplyBodies,
  priorQuoteMessages,
  replyAlreadyHasQuote,
} from "./replyQuote.ts";
import type { Message, Person } from "./types.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
});

const people: Record<string, Person> = {
  "maya@northline.co": person("Maya Chen", "maya@northline.co"),
  "jordan@northline.co": person("Jordan Hale", "jordan@northline.co"),
  "ryan@spotparking.app": person("Ryan Hagerty", "ryan@spotparking.app"),
};

function person(name: string, email: string): Person {
  return { name, email, initials: name.slice(0, 1), color: "gray" };
}

function message(partial: Partial<Message> & Pick<Message, "id" | "from" | "body" | "sentAt">): Message {
  return {
    conversationID: "t1",
    recipientEmails: ["ryan@spotparking.app"],
    attachments: [],
    ...partial,
  };
}

const first = message({
  id: "m1",
  from: "maya@northline.co",
  fromName: "Maya Chen",
  sentAt: "2026-12-20T17:04:00.000Z",
  body: "Can you review the lot plan?",
  htmlBody: "<div>Can you review the <b>lot plan</b>?</div>",
});

const second = message({
  id: "m2",
  from: "ryan@spotparking.app",
  fromName: "Ryan Hagerty",
  sentAt: "2026-12-21T15:12:00.000Z",
  body: "Looks good. I will send notes tomorrow.",
  htmlBody: "<div>Looks good. I will send notes tomorrow.</div>",
});

const third = message({
  id: "m3",
  from: "jordan@northline.co",
  fromName: "Jordan Hale",
  sentAt: "2026-12-22T18:30:00.000Z",
  body: "Please add the north gate camera.",
  htmlBody: "<div>Please add the north gate camera.</div>",
});

test("a thread with no prior real messages adds no quote", () => {
  const signed = "<div>Thanks, I will take a look.</div>";
  const bodies = outgoingReplyBodies({ signed, messages: [], people });
  assert.equal(bodies.html, signed);
  assert.equal(bodies.text.includes("wrote:"), false);
  assert.equal(buildReplyQuote([]), null);
});

test("drafts, scheduled rows, queued sends, and reactions stay out of the quote", () => {
  const draft = message({
    id: "draft",
    from: "ryan@spotparking.app",
    sentAt: "2026-12-22T19:00:00.000Z",
    body: "unsent draft",
    isDraft: true,
  });
  const scheduled = message({
    id: "later",
    from: "ryan@spotparking.app",
    sentAt: "2026-12-22T19:05:00.000Z",
    body: "scheduled reply",
    isDraft: true,
    scheduledAt: "2026-12-23T12:00:00.000Z",
  });
  const queued = message({
    id: "queued",
    from: "ryan@spotparking.app",
    sentAt: "2026-12-22T19:06:00.000Z",
    body: "queued reply",
  });
  const reaction = message({
    id: "react",
    from: "maya@northline.co",
    sentAt: "2026-12-22T19:07:00.000Z",
    body: "👍",
    reaction: { emoji: "👍" },
  });
  const prior = priorQuoteMessages([first, draft, scheduled, queued, reaction], ["queued"]);
  assert.deepEqual(
    prior.map((item) => item.id),
    ["m1"],
  );
});

test("a single-message reply quotes that message in HTML and plain text", () => {
  const signed = "<div>Thanks, I will take a look.</div>";
  const bodies = outgoingReplyBodies({ signed, messages: [first], people });
  assert.ok(bodies.html);
  assert.match(bodies.html, /class="gmail_quote"/);
  assert.match(bodies.html, /class="gmail_attr"/);
  assert.match(bodies.html, /lot plan/);
  assert.match(bodies.html, /<b>lot plan<\/b>/);
  assert.match(bodies.html, /maya@northline\.co/);
  assert.ok(bodies.html.indexOf("Thanks, I will take a look.") < bodies.html.indexOf("gmail_quote"));
  assert.match(bodies.text, /^Thanks, I will take a look\.\n\nOn /);
  assert.match(bodies.text, /Maya Chen <maya@northline\.co> wrote:/);
  assert.match(bodies.text, /^> Can you review the lot plan\?/m);
  assert.equal(bodies.html.includes(signed), true);
});

test("a multi-message reply quotes every prior body and does not nest leftover quotes twice", () => {
  const quotedSecond = message({
    ...second,
    htmlBody:
      `<div>Looks good. I will send notes tomorrow.</div>` +
      `<div class="gmail_quote"><div class="gmail_attr">On earlier wrote:<br></div>` +
      `<blockquote class="gmail_quote">Can you review the lot plan?</blockquote></div>`,
    body: "Looks good. I will send notes tomorrow.\n\nOn earlier wrote:\n> Can you review the lot plan?",
  });
  const bodies = outgoingReplyBodies({
    signed: "<div>North gate camera is on the revised plan.</div>",
    messages: [first, quotedSecond, third],
    people,
  });
  assert.ok(bodies.html);
  assert.match(bodies.html, /Can you review the <b>lot plan<\/b>\?/);
  assert.match(bodies.html, /Looks good\. I will send notes tomorrow\./);
  assert.match(bodies.html, /Please add the north gate camera\./);
  assert.equal((bodies.html.match(/Can you review the/g) ?? []).length, 1);
  assert.equal((bodies.html.match(/Looks good\. I will send notes tomorrow\./g) ?? []).length, 1);
  assert.match(bodies.text, /Maya Chen <maya@northline\.co> wrote:/);
  assert.match(bodies.text, /Ryan Hagerty <ryan@spotparking\.app> wrote:/);
  assert.match(bodies.text, /Jordan Hale <jordan@northline\.co> wrote:/);
  assert.match(bodies.text, />+ Can you review the lot plan\?/);
  assert.match(bodies.text, /Looks good\. I will send notes tomorrow\./);
  assert.match(bodies.text, /Please add the north gate camera\./);
});

test("an @-mention reply keeps the chip and still quotes prior messages for the new Cc", () => {
  const chip = mentionChipHtml(people["jordan@northline.co"]!, true);
  const signed = `<div>Looping in ${chip}for the camera note.</div>`;
  const bodies = outgoingReplyBodies({ signed, messages: [first, second], people });
  assert.ok(bodies.html);
  assert.match(bodies.html, /class="z8l-mention"/);
  assert.match(bodies.html, /data-mention="jordan@northline\.co"/);
  assert.match(bodies.html, /data-mention-cc="1"/);
  assert.match(bodies.html, /Can you review the <b>lot plan<\/b>\?/);
  assert.match(bodies.html, /Looks good\. I will send notes tomorrow\./);
  assert.match(bodies.text, /Looping in Jordan Hale/);
  assert.match(bodies.text, /Maya Chen <maya@northline\.co> wrote:/);
});

test("a manual /quote in the draft does not append a second history block", () => {
  const signed = `<div>See this.</div><blockquote class="slash-quote">Can you review the lot plan?</blockquote>`;
  assert.equal(replyAlreadyHasQuote(signed), true);
  const bodies = outgoingReplyBodies({ signed, messages: [first, second], people });
  assert.equal(bodies.html, signed);
  assert.equal(bodies.text.includes("Looks good"), false);
});

test("the local optimistic body stays the signed reply without quoted history", () => {
  const signed = "<div>Thanks, I will take a look.</div>";
  const bodies = outgoingReplyBodies({ signed, messages: [first], people });
  assert.equal(signed.includes("gmail_quote"), false);
  assert.equal(signed.includes("wrote:"), false);
  assert.notEqual(bodies.html, signed);
  const bubble = messageBubbleHtml({
    id: "local",
    from: "ryan@spotparking.app",
    body: signed,
    htmlBody: signed,
  });
  assert.match(bubble, /Thanks, I will take a look/);
  assert.doesNotMatch(bubble, /wrote:/);
  assert.doesNotMatch(bubble, /gmail_quote/);
});

test("round-trip parsing hides the generated quote from the visible reply", () => {
  const signed = "<div>Thanks, I will take a look.</div>";
  const bodies = outgoingReplyBodies({ signed, messages: [first, second], people });
  assert.ok(bodies.html);

  const htmlSplit = splitHtmlQuote(bodies.html);
  assert.match(htmlSplit.visible, /Thanks, I will take a look/);
  assert.doesNotMatch(htmlSplit.visible, /wrote:/);
  assert.doesNotMatch(htmlSplit.visible, /<br\s*\/?>\s*$/i);
  assert.match(htmlSplit.quoted, /gmail_attr/);
  assert.match(htmlSplit.quoted, /wrote:/);
  assert.match(htmlSplit.quoted, /lot plan/);

  const peeled = peelEmail(bodies.html);
  assert.equal(peeled.visibleText, "Thanks, I will take a look.");
  assert.doesNotMatch(peeled.visibleText, /wrote:/);
  assert.match(peeled.quotedText, /wrote:/);

  const bubble = emailHtmlForBubble(bodies.html);
  assert.match(bubble, /Thanks, I will take a look/);
  assert.doesNotMatch(bubble, /wrote:/);
  assert.doesNotMatch(bubble, /gmail_quote/);
  assert.doesNotMatch(bubble, /lot plan/);
  assert.equal(htmlToText(bubble).trim(), "Thanks, I will take a look.");

  const plainSplit = splitPlainQuote(bodies.text);
  assert.equal(plainSplit.visible.trim(), "Thanks, I will take a look.");
  assert.match(plainSplit.quoted.trim(), /^On /);
  assert.match(plainSplit.quoted, /wrote:/);
  assert.doesNotMatch(plainSplit.visible, /wrote:/);
});

test("a short reply still splits the generated Gmail quote", () => {
  const bodies = outgoingReplyBodies({
    signed: "<div>Yes.</div>",
    messages: [first],
    people,
  });
  assert.ok(bodies.html);
  const split = splitHtmlQuote(bodies.html);
  assert.equal(htmlToText(split.visible).trim(), "Yes.");
  assert.match(split.quoted, /wrote:/);
  const bubble = emailHtmlForBubble(bodies.html);
  assert.equal(htmlToText(bubble).trim(), "Yes.");
});

test("sendReply, scheduleReply, and publishReviewed attach quoted history only to MIME", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  assert.match(store, /function quotedReplyBodies\(/);
  const sendReply = sliceFn(store, "sendReply(conversationID: string", "sendReviewKeyword(");
  const scheduleReply = sliceFn(store, "scheduleReply(conversationID: string", "scheduleNew(");
  const reviewed = sliceFn(store, "function commitReviewedReply(", "async function sendReviewerNote(");
  for (const block of [sendReply, scheduleReply, reviewed]) {
    assert.match(block, /quotedReplyBodies\(/);
    assert.match(block, /body: signed/);
    assert.match(block, /text: outgoing\.text/);
    assert.match(block, /html: outgoing\.html/);
  }
  assert.match(sendReply, /htmlBody: looksLikeHtml\(signed\) \? signed : undefined/);
  assert.match(scheduleReply, /htmlBody: looksLikeHtml\(signed\) \? signed : undefined/);
  assert.match(reviewed, /htmlBody: looksLikeHtml\(signed\) \? signed : undefined/);
});

test("quote dates use the Gmail On-wrote shape", () => {
  assert.match(gmailQuoteDate(first.sentAt), /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4} at \d{1,2}:\d{2} [AP]M$/);
});

function sliceFn(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing ${start}`);
  assert.ok(to > from, `missing ${end} after ${start}`);
  return source.slice(from, to);
}

test("reply bodies keep typed edge blank lines and gaps before the quote", () => {
  const signed =
    '<div dir="ltr"><div><br></div><div>Thanks!</div><div><br></div><div><br></div><div>More below</div><div><br></div></div>';
  const bodies = outgoingReplyBodies({ signed, messages: [first], people });
  // One typed trailing blank line + the quote junction's blank line = two
  // blank lines before "On ...", matching the HTML (blank div + <br>).
  assert.ok(bodies.text.startsWith("\nThanks!\n\n\nMore below\n\n\nOn "), bodies.text);
  assert.ok(bodies.html?.startsWith(signed), "signed HTML is an exact prefix; quote appends after it");
  assert.match(bodies.text, /> Can you review the lot plan\?/);
});

test("reply plain text keeps list markers and link URLs from the draft", () => {
  const signed =
    '<div dir="ltr"><div>Plan:</div><ul><li>one</li><li>two</li></ul><div>see <a href="https://example.com/p">the plan</a></div></div>';
  const bodies = outgoingReplyBodies({ signed, messages: [], people });
  assert.equal(bodies.text, "Plan:\n- one\n- two\nsee the plan (https://example.com/p)");
});
