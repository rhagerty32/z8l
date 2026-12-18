import assert from "node:assert/strict";
import test from "node:test";
import { parseSmartCard } from "./smartCardParse.js";

test("reads a Google Docs share instead of the sample card", () => {
  const card = parseSmartCard({
    from: "Robert Zorabedian (via Google Docs) <drive-shares-dm-noreply@google.com>",
    subject: 'Document shared with you: "TEZ VALET. United Parking. Spot Parking"',
    body: "Robert Zorabedian (rmz@unitedparkingvalet.com) has invited you to edit the following document: TEZ VALET. United Parking. Spot Parking Robert Zorabedian is outside your organization.",
    html: '<a href="https://docs.google.com/document/d/FILE1/edit?usp=sharing">Open</a>',
  });
  assert.equal(card?.kind, "drive");
  if (card?.kind !== "drive") return;
  assert.equal(card.fileName, "TEZ VALET. United Parking. Spot Parking");
  assert.equal(card.sharerName, "Robert Zorabedian");
  assert.equal(card.sharerInitials, "RZ");
  assert.equal(card.permission, "Can edit");
  assert.equal(card.fileMeta, "Google Docs");
  assert.equal(card.shareScope, "Outside your organization");
  assert.equal(card.note, undefined);
  assert.equal(card.openUrl, "https://docs.google.com/document/d/FILE1/edit?usp=sharing");
});

test("detects GitHub review request notifications", () => {
  const card = parseSmartCard({
    from: "Dean Smith <notifications@github.com>",
    subject: "[spot-parking/api] Add citation schedule sync endpoint (#482)",
    body: "Dean Smith requested your review on pull request #482.",
  });
  assert.equal(card?.kind, "github");
  assert.equal(card?.display, "card");
});

test("detects Front Range Water bill with high confidence", () => {
  const card = parseSmartCard({
    from: "Front Range Water <billing@frontrangewater.org>",
    subject: "Your December statement is ready",
    body: "Your Front Range Water bill for November service is $86.40 due Jan 5.",
  });
  assert.equal(card?.kind, "bill");
  assert.equal(card?.display, "card");
});

test("does not turn a sales reply about target regions into an order card", () => {
  const card = parseSmartCard({
    from: "Thomas (CMC TECH) <tchi@cmctech.example>",
    subject: "Re: Spot Parking | OEM RFO – Solar-Powered ALPR",
    body: "Target regions or states, so we can size the system for winter sun hours. Whether you plan to provide your own SIMs and data plans, or want us to supply them.",
  });
  assert.equal(card, null);
});

test("still reads a Target order confirmation", () => {
  const card = parseSmartCard({
    from: "Target <orders@target.com>",
    subject: "Your order confirmation",
    body: "Your order has shipped. Tracking number 1Z999. Out for delivery Monday.",
  });
  assert.equal(card?.kind, "order");
});

test("reads Gemini meeting notes as a notes card", () => {
  const card = parseSmartCard({
    from: "Gemini <gemini-notes@google.com>",
    subject: "Notes: “Weekly Implementation Call” Dec 18, 2026",
    body: "These notes have been sent to invited guests. Rainy weather in Florida temporarily slowed down installation work at Hotel Alba.",
    html: '<a href="https://docs.google.com/document/d/FILE/edit">Open meeting notes</a>',
  });
  assert.equal(card?.kind, "notes");
  if (card?.kind !== "notes") return;
  assert.equal(card.source, "Gemini");
  assert.equal(card.meeting, "Weekly Implementation Call");
  assert.equal(card.when, "Dec 18, 2026");
  assert.equal(card.openUrl, "https://docs.google.com/document/d/FILE/edit");
  assert.match(card.summary, /Hotel Alba/);
});

test("meeting notes summary uses the first point, not glued headings", () => {
  const card = parseSmartCard({
    from: "Gemini <gemini-notes@google.com>",
    subject: "Notes: “Weekly Implementation Call” Dec 18, 2026",
    body: "Quick Notes EPGS and Hotel Alba ImplementationRainy weather in Florida temporarily slowed down installation work at Hotel Alba.",
    html: "<strong>EPGS</strong><ul><li>Rainy weather in Florida temporarily slowed down installation work at Hotel Alba.</li></ul>",
  });
  assert.equal(card?.kind, "notes");
  if (card?.kind !== "notes") return;
  assert.equal(card.summary, "Rainy weather in Florida temporarily slowed down installation work at Hotel Alba.");
});

test("reads a Read AI meeting report as a notes card", () => {
  const card = parseSmartCard({
    from: "Cooper Young <executiveassistant@e.read.ai>",
    subject: "Spot All Hands on December 4, 2026 @ 1:30 PM | Read Meeting Report",
    body: "The meeting covered sales and installation updates alongside product demonstrations for parking operators and partners.",
  });
  assert.equal(card?.kind, "notes");
  if (card?.kind !== "notes") return;
  assert.equal(card.source, "Read AI");
  assert.equal(card.meeting, "Spot All Hands");
  assert.equal(card.when, "December 4, 2026 @ 1:30 PM");
});

test("a normal message is not a meeting notes card", () => {
  const card = parseSmartCard({
    from: "Alex Kim <alex@example.com>",
    subject: "Notes from the call",
    body: "Here are the notes I promised after our call this morning.",
  });
  assert.notEqual(card?.kind, "notes");
});

test("low-confidence bill marker shows fallback bar", () => {
  const card = parseSmartCard({
    from: "Front Range Water <billing@frontrangewater.org>",
    subject: "Your December statement is ready",
    body: "low-confidence-bill Front Range Water statement",
  });
  assert.equal(card?.kind, "bill");
  assert.equal(card?.display, "fallback");
});