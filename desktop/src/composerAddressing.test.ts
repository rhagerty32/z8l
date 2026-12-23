import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { recipientSummaryTitle } from "./recipientSummary.ts";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const fromPicker = readFileSync(join(here, "components/FromPicker.tsx"), "utf8");
const recipientEditor = readFileSync(join(here, "components/RecipientEditor.tsx"), "utf8");

function bodiesFor(selector: string): string[] {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out;
}

function decls(selector: string): string {
  return bodiesFor(selector).join(";");
}

test("collapsed To/Cc/Bcc tooltips keep the full addresses", () => {
  const longTo =
    "transactions.4575869.3711659_msg_4330070.40808a80e0@4575869.email.netsuite.com";
  assert.equal(recipientSummaryTitle({ to: [longTo], cc: [], bcc: [] }), longTo);
  assert.equal(
    recipientSummaryTitle({ to: [longTo], cc: ["cc@spotparking.com"], bcc: ["hidden@spotparking.com"] }),
    `${longTo}\nCc cc@spotparking.com\nBcc hidden@spotparking.com`,
  );
  assert.equal(recipientSummaryTitle({ to: [], cc: [], bcc: [] }), "Edit recipients");
});

test("the composer header is a flex row, not an overlay with a magic gutter", () => {
  const addressing = decls(".composer-addressing");
  assert.match(addressing, /display:\s*flex/);
  assert.match(addressing, /flex-direction:\s*row/);
  assert.match(addressing, /flex-wrap:\s*nowrap/);
  assert.match(addressing, /min-width:\s*0/);

  const actions = decls(".composer-addressing .composer-address-actions");
  assert.match(actions, /position:\s*static/);
  assert.match(actions, /min-width:\s*0/);
  assert.match(actions, /max-width:\s*50%/);
  assert.doesNotMatch(actions, /position:\s*absolute/);
  assert.doesNotMatch(css, /padding-right:\s*148px/);

  const summary = decls(".composer-addressing .recipient-summary");
  assert.match(summary, /overflow:\s*hidden/);
  const headerAndSummary = decls(".composer-addressing .recipient-header") + decls(".composer-addressing .recipient-summary");
  assert.match(headerAndSummary, /min-width:\s*0/);
  assert.match(headerAndSummary, /flex:\s*1 1 0/);
});

test("TO and FROM ellipsize; labels, chevrons, and controls do not shrink", () => {
  const segment = decls(".recipient-segment");
  assert.match(segment, /min-width:\s*0/);
  assert.match(segment, /overflow:\s*hidden/);

  const address = decls(".recipient-segment span");
  assert.match(address, /min-width:\s*0/);
  assert.match(address, /overflow:\s*hidden/);
  assert.match(address, /text-overflow:\s*ellipsis/);
  assert.match(address, /white-space:\s*nowrap/);

  const label = decls(".recipient-segment em");
  assert.match(label, /flex:\s*none/);
  const chevron = decls(".recipient-summary-chevron");
  assert.match(chevron, /flex:\s*none/);

  const from = decls(".composer-from-picker");
  assert.match(from, /min-width:\s*0/);
  assert.match(from, /overflow:\s*hidden/);
  const fromValue = decls(".composer-from-value");
  assert.match(fromValue, /min-width:\s*0/);
  assert.match(fromValue, /text-overflow:\s*ellipsis/);
  assert.match(fromValue, /white-space:\s*nowrap/);
  assert.match(decls(".composer-from-label"), /flex:\s*none/);
  assert.match(decls(".composer-from-chevron"), /flex:\s*none/);

  const controls = decls(".composer-addressing .reply-mode") + decls(".composer-addressing .composer-expand");
  assert.match(controls, /flex:\s*none/);
});

test("expanded chips and lanes also clip instead of overflowing FROM", () => {
  assert.match(decls(".recipient-row"), /min-width:\s*0/);
  assert.match(decls(".recipient-lane"), /min-width:\s*0/);
  assert.match(decls(".recipient-field"), /min-width:\s*0/);
  const chip = decls(".recipient-chip");
  assert.match(chip, /min-width:\s*0/);
  assert.match(chip, /max-width:\s*100%/);
  const chipName = decls(".recipient-chip-name");
  assert.match(chipName, /min-width:\s*0/);
  assert.match(chipName, /text-overflow:\s*ellipsis/);
  assert.match(decls(".recipient-chip button"), /flex:\s*none/);
});

test("truncated TO and FROM keep a title with the full address", () => {
  assert.match(recipientEditor, /title=\{summaryTitle\}/);
  assert.match(recipientEditor, /title=\{book\.to\.join\(", "\)\}/);
  assert.match(recipientEditor, /title=\{book\.cc\.join\(", "\)\}/);
  assert.match(recipientEditor, /title=\{book\.bcc\.join\(", "\)\}/);
  assert.match(fromPicker, /title=\{tooltip\}/);
  assert.match(fromPicker, /className="composer-from-value"/);
});

test("Tab and blur commit a typed recipient", () => {
  assert.match(recipientEditor, /registerRecipientCommit/);
  assert.match(recipientEditor, /commitHighlighted\(\)/);
  const tab = recipientEditor.slice(recipientEditor.indexOf('if (event.key === "Tab"'));
  assert.match(tab, /query\.trim\(\)/);
  const blur = recipientEditor.slice(recipientEditor.indexOf("onBlur={() => {"));
  assert.match(blur, /commitHighlighted\(\)|commitRaw\(/);
});
