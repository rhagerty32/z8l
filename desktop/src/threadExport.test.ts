import assert from "node:assert/strict";
import test from "node:test";
import { buildThreadEml, buildThreadPrintHtml, exportFilename } from "./threadExport.ts";
import type { Conversation, Message } from "./types";

const conversation = {
  id: "c1",
  subject: "Plan / Q4: launch?",
  lastMessageAt: "2026-12-20T00:00:00.000Z",
  localTitle: null,
} as Conversation;
const messages = [
  {
    id: "m1",
    from: "a@example.com",
    sentAt: "2026-12-20T00:00:00.000Z",
    body: "Hello <b>world</b>",
    recipientEmails: ["me@example.com"],
    attachments: [{ filename: "deck.pdf" }],
  },
] as Message[];

test("eml export carries headers and transcript", () => {
  const eml = buildThreadEml(conversation, messages);
  assert.match(eml, /Subject: Plan \/ Q4: launch\?/);
  assert.match(eml, /Hello <b>world<\/b>/);
  assert.match(eml, /Attachments: deck\.pdf/);
});

test("print html escapes message text; filename is filesystem-safe", () => {
  const html = buildThreadPrintHtml(conversation, messages);
  assert.match(html, /Hello &lt;b&gt;world&lt;\/b&gt;/);
  assert.equal(exportFilename(conversation, "pdf"), "Plan Q4 launch.pdf");
});
