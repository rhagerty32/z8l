import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { buildReviewEmailHtml } from "./reviewEmail.ts";
import { parseReviewNotice } from "./reviewNotice.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
});

const html = buildReviewEmailHtml({
  sender: "cayson@spotparking.com",
  senderName: "Cayson Howard",
  sendAt: new Date("2026-12-18T00:44:00.000Z"),
  timeZone: "America/Denver",
  now: new Date("2026-12-17T23:44:00.000Z"),
  to: ["bwebster@parkpliant.com"],
  cc: [],
  bcc: [],
  subject: "Multiple Citation handling",
  attachments: [],
  body: "Hey Bob,\n\nI have a question about citations.\n\nthanks,\nCayson",
  version: 1,
  concernMailto: "mailto:cayson@spotparking.com?subject=Re%3A%20%5BReview%5D%20Multiple%20Citation%20handling",
});

test("a review notice keeps the draft and the three reply buttons", () => {
  const notice = parseReviewNotice(html);
  assert.ok(notice);
  assert.equal(notice.lead, "No action needed");
  assert.match(notice.detail, /sends automatically/);
  assert.equal(notice.rows.find((row) => row.label === "To")?.value, "bwebster@parkpliant.com");
  assert.equal(notice.rows.find((row) => row.label === "Subject")?.value, "Multiple Citation handling");
  assert.match(notice.body, /Hey Bob/);
  assert.deepEqual(
    notice.actions.map((action) => action.label),
    ["Looks good", "Hold", "Send now"],
  );
  assert.match(notice.note, /Cayson Howard/);
});

test("a review notice still parses after the mail client drops data-action", () => {
  const stripped = html.replace(/\sdata-action="[a-z_]+"/g, "");
  const notice = parseReviewNotice(stripped);
  assert.ok(notice);
  assert.deepEqual(
    notice.actions.map((action) => action.id),
    ["looks_good", "hold", "send_now"],
  );
  assert.match(notice.body, /thanks/);
});

test("a normal note is not a review notice", () => {
  assert.equal(parseReviewNotice("<p>Can you review the window quote?</p>"), null);
});
