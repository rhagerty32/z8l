import assert from "node:assert/strict";
import test from "node:test";
import { presentThreadQuote, quoteMeta, splitSignature } from "./threadDisplay.ts";

const quoted = [
  "On Sun, Dec 20, 2026 at 5:04 PM Maya Chen wrote:",
  "> Can you review the lot plan?",
  "> The gate code is 4412.",
].join("\n");

test("quoteMeta peels the first quoted line and counts the rest", () => {
  const meta = quoteMeta(quoted);
  assert.equal(meta.peek, "On Sun, Dec 20, 2026 at 5:04 PM Maya Chen wrote:");
  assert.equal(meta.lines, 3);
  assert.deepEqual(quoteMeta("   "), { lines: 0, peek: "" });
});

test("quote style none hides quoted history in the bubble", () => {
  const shown = presentThreadQuote(quoted, "none");
  assert.equal(shown.show, false);
  assert.equal(shown.kind, "none");
  assert.equal(shown.label, "");
});

test("quote style chips shows a Quoted control when history exists", () => {
  const shown = presentThreadQuote(quoted, "chips");
  assert.equal(shown.show, true);
  assert.equal(shown.kind, "chips");
  assert.equal(shown.label, "Quoted");
  assert.equal(shown.lines, 3);
  assert.match(shown.quoted, /lot plan/);
});

test("quote style peek shows the first quoted line plus a count", () => {
  const shown = presentThreadQuote(quoted, "peek");
  assert.equal(shown.show, true);
  assert.equal(shown.kind, "peek");
  assert.match(shown.label, /Maya Chen wrote/);
  assert.match(shown.label, /3/);
  assert.equal(shown.peek, "On Sun, Dec 20, 2026 at 5:04 PM Maya Chen wrote:");
});

test("quote presentation stays hidden when there is no quoted history", () => {
  for (const style of ["chips", "peek", "none"] as const) {
    const shown = presentThreadQuote("", style);
    assert.equal(shown.show, false, style);
  }
});

test("splitSignature peels a brand footer that sits above the copyright", () => {
  const visible = [
    "Questions? Contact us at support@x.ai.",
    "              ",
    "                SpaceXSI ",
    "              ",
    "              ",
    "                Download Cursor ·",
    "                Download Grok Bot ·",
    "                API Console ·",
    "                Docs",
    "              ",
    "                © 2026 SpaceX Super Intelligence LLC. ",
    "                800 W Cesar Chavez St., Austin, TX 78701, USA.",
  ].join("\n");
  const split = splitSignature(
    visible,
    undefined,
    "SpaceXSI Team\n© 2026 SpaceX Super Intelligence LLC\n800 W Cesar Chavez St., Austin, TX 78701, USA",
  );
  assert.match(split.body, /support@x\.ai/);
  assert.doesNotMatch(split.body, /SpaceXSI/);
  assert.doesNotMatch(split.body, /Download Cursor/);
  assert.match(split.signature, /SpaceXSI/);
});
