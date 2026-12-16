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

test("low-confidence bill marker shows fallback bar", () => {
  const card = parseSmartCard({
    from: "Front Range Water <billing@frontrangewater.org>",
    subject: "Your December statement is ready",
    body: "low-confidence-bill Front Range Water statement",
  });
  assert.equal(card?.kind, "bill");
  assert.equal(card?.display, "fallback");
});