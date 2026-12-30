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
