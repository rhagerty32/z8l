import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { recipientClarity } from "./recipientClarity.ts";

const ME = new Set(["ryan@spotparking.com"]);
const msg = (extra: object) => ({ recipientEmails: [], ...extra });

test("cc'd reader gets the Cc badge and pill, sections in To/Cc order", () => {
  const got = recipientClarity(
    msg({
      toEmails: ["cooper@spotparking.com"],
      ccEmails: ["ryan@spotparking.com", "lorenzo@spotparking.com"],
      recipientEmails: ["cooper@spotparking.com", "ryan@spotparking.com", "lorenzo@spotparking.com"],
    }),
    ME,
    false,
  );
  assert.equal(got.relation, "cc");
  assert.equal(got.badge, "Cc");
  assert.equal(got.pill, "You were Cc'd");
  assert.deepEqual(got.sections.map((s) => [s.label, s.emails.length]), [["To", 1], ["Cc", 2]]);
});

test("addressed to you: no badge, Sent to you pill", () => {
  const got = recipientClarity(
    msg({ toEmails: ["Ryan@SpotParking.com"], ccEmails: ["cooper@spotparking.com"] }),
    ME,
    false,
  );
  assert.equal(got.relation, "to");
  assert.equal(got.badge, null);
  assert.equal(got.pill, "Sent to you");
});

test("to beats cc when listed in both, and the person shows once", () => {
  const got = recipientClarity(
    msg({
      toEmails: ["ryan@spotparking.com"],
      ccEmails: ["ryan@spotparking.com", "ashley@spotparking.com"],
    }),
    ME,
    false,
  );
  assert.equal(got.relation, "to");
  assert.equal(got.badge, null);
  assert.deepEqual(got.sections[1]?.emails, ["ashley@spotparking.com"]);
});

test("bcc'd reader gets the Bcc badge; other bcc names stay hidden", () => {
  const got = recipientClarity(
    msg({
      toEmails: ["cooper@spotparking.com"],
      bccEmails: ["ryan@spotparking.com", "audit@spotparking.com"],
    }),
    ME,
    false,
  );
  assert.equal(got.relation, "bcc");
  assert.equal(got.badge, "Bcc");
  assert.equal(got.pill, "You were Bcc'd");
  assert.deepEqual(got.sections.at(-1)?.emails, ["ryan@spotparking.com"]);
});

test("own sent mail shows every bcc and no badge", () => {
  const got = recipientClarity(
    msg({
      toEmails: ["jeff@evolutionpgs.com"],
      ccEmails: ["ryan@spotparking.com"],
      bccEmails: ["crm@hubspot.com"],
    }),
    ME,
    true,
  );
  assert.equal(got.relation, "sent");
  assert.equal(got.badge, null);
  assert.equal(got.pill, "You sent this");
  assert.deepEqual(got.sections.map((s) => s.label), ["To", "Cc", "Bcc"]);
});

test("flat recipient list only: non-cc/bcc counts as To", () => {
  const got = recipientClarity(
    msg({
      recipientEmails: ["cooper@spotparking.com", "ryan@spotparking.com"],
      ccEmails: ["ryan@spotparking.com"],
    }),
    ME,
    false,
  );
  assert.equal(got.relation, "cc");
  assert.deepEqual(got.sections[0]?.emails, ["cooper@spotparking.com"]);
});

test("not listed at all: no badge, no pill, sections still listed", () => {
  const got = recipientClarity(msg({ toEmails: ["list@spotparking.com"] }), ME, false);
  assert.equal(got.relation, "unknown");
  assert.equal(got.badge, null);
  assert.equal(got.pill, null);
  assert.equal(got.sections.length, 1);
});

test("popover wears the thread-face tooltip surface, with no caret tail", () => {
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  // Same surface rule as the existing sender tooltip.
  assert.match(css, /\.thread-face-tip,\s*\.rc-pop\s*\{[^}]*background:\s*var\(--bg-elev\)/);
  assert.match(css, /\.thread-face-tip,\s*\.rc-pop\s*\{[^}]*box-shadow:\s*var\(--shadow-popover\)/);
  assert.match(css, /\.thread-face-tip,\s*\.rc-pop\s*\{[^}]*border-radius:\s*6px/);
  // No little tail: no pseudo-element caret on the popover.
  assert.doesNotMatch(css, /\.rc-pop::?(before|after)/);
});

test("recipient rows open contacts, emails copy, and hover previews beside the list", () => {
  const source = readFileSync(new URL("./components/RecipientName.tsx", import.meta.url), "utf8");
  const person = readFileSync(new URL("./components/PersonProfilePopover.tsx", import.meta.url), "utf8");

  assert.match(source, /aria-label=\{`Open contact page for \$\{person\.name\}`\}/);
  assert.match(source, /actions\(\)\.openContactPage\(email\)/);
  assert.match(source, /data-rc-copy=""/);
  assert.match(source, /event\.stopPropagation\(\);\s*void copyEmail\(email\)/);
  assert.match(source, /placement="side"/);
  assert.match(source, /preview\s*\n\s*returnFocus=/);
  assert.match(source, /event\.key === "ArrowDown" \|\| event\.key === "ArrowUp"/);
  assert.match(source, /event\.key === "ArrowRight" && row && email/);

  // The side card is a preview owned by the recipients popover: it flips at
  // viewport edges and must not steal focus on hover.
  assert.match(person, /placeSubmenu\(anchor, box\.width, box\.height\)/);
  assert.match(person, /if \(!placed \|\| preview\) return;/);
  assert.match(person, /aria-modal=\{preview \? false : true\}/);
});

test("contact preview survives the diagonal pointer path to its buttons", () => {
  const source = readFileSync(new URL("./components/RecipientName.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");

  // Safe-triangle bridge from the previewed row to the side card: crossed
  // sibling rows cannot steal/hide the preview while aiming at the card.
  assert.match(source, /bridgeContains\(point, apex, from, to\)/);
  assert.match(source, /bridgeHoldsFor\(email, person, isSelf, row, returnFocus/);
  // Resting on a crossed row still switches to that row.
  assert.match(source, /Resting on the crossed row/);
  assert.match(source, /armBridgeRest\(\);/);
  // Entering the card clears the bridge and both close timers.
  assert.match(source, /onPointerEnter=\{\(\) => \{\s*clearBridge\(\);\s*clearCloseTimer\(\);\s*clearPreviewTimer\(\);/);
  // Leaving the triangle releases to the row under the pointer.
  assert.match(source, /document\.elementFromPoint\(point\.x, point\.y\)/);
  // Longer grace while a preview is open, plus an invisible CSS bridge
  // across the gap between list and card.
  assert.match(source, /previewRef\.current \? 420 : 140/);
  assert.match(css, /\.person-popover\.is-preview::before \{[^}]*inset: -6px -16px/);
  // The corridor arms on any exit toward the card, not only when crossing a
  // sibling row: a single-recipient list has no sibling to cross, and the
  // diagonal across the gap must not run out the hide timers.
  assert.match(source, /const leaveTowardCard = \(point: MenuPoint\)/);
  assert.match(source, /if \(previewRef\.current && armBridge\(point\)\) return;/);
  assert.match(source, /leaveTowardCard\(\{ x: event\.clientX, y: event\.clientY \}\)/);
  // Hide timers re-check the pointer is really outside our own surfaces.
  assert.match(source, /!bridge\.current && !pointerInsideOwn\(\)/);
  assert.match(source, /!previewFocus\.current && !pointerInsideOwn\(\)/);
});
