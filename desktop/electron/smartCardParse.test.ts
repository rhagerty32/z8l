import assert from "node:assert/strict";
import test from "node:test";
import { parseSmartCard } from "./smartCardParse.js";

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