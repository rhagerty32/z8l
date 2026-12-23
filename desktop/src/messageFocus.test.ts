import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { collapseAllDirection, messageActionTarget, stepMessageIndex } from "./messageFocus.ts";

test("keyboard quote toggle looks for the bubble attribute the HTML actually uses", () => {
  const src = readFileSync(new URL("./messageFocus.ts", import.meta.url), "utf8");
  assert.match(src, /QUOTE_TOGGLE = "\[data-z8l-quote-toggle\]"/);
  assert.doesNotMatch(src, /QUOTE_TOGGLE = "\[data-quote-toggle\]"/);
});

test("message focus starts at the top for next and the bottom for previous", () => {
  assert.equal(stepMessageIndex(0, -1, 1), -1);
  assert.equal(stepMessageIndex(4, -1, 1), 0);
  assert.equal(stepMessageIndex(4, -1, -1), 3);
});

test("message focus clamps at the ends of the thread", () => {
  assert.equal(stepMessageIndex(4, 0, -1), 0);
  assert.equal(stepMessageIndex(4, 3, 1), 3);
  assert.equal(stepMessageIndex(4, 1, 1), 2);
  assert.equal(stepMessageIndex(4, 2, -1), 1);
});

test("collapse all expands when any quote or group is closed", () => {
  assert.equal(collapseAllDirection([]), "none");
  assert.equal(collapseAllDirection([false]), "expand");
  assert.equal(collapseAllDirection([true, false]), "expand");
  assert.equal(collapseAllDirection([true, true]), "collapse");
});

test("message actions use the focused bubble, or the newest one", () => {
  const older = { id: "older" } as unknown as HTMLElement;
  const newer = { id: "newer" } as unknown as HTMLElement;
  const bubbles = [older, newer];
  assert.equal(messageActionTarget(bubbles, newer), newer);
  assert.equal(messageActionTarget(bubbles, older), older);
  assert.equal(messageActionTarget(bubbles, null), newer);
  assert.equal(messageActionTarget(bubbles, { id: "outside" } as unknown as HTMLElement), newer);
  assert.equal(messageActionTarget([], null), null);
});
