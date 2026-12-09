import assert from "node:assert/strict";
import test from "node:test";
import { BODY_KEEP_MS, BODY_SNIPPET_CHARS, cullStaleBodies, type CullableMessage } from "./bodyCull.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");

function message(patch: Partial<CullableMessage> = {}): CullableMessage {
  return {
    sentAt: new Date(NOW - BODY_KEEP_MS - 60_000).toISOString(),
    body: "x".repeat(BODY_SNIPPET_CHARS + 40),
    htmlBody: "<p>hello</p>",
    rawHtmlBody: "<html>hello</html>",
    quotedBody: "quoted",
    signatureBody: "sig",
    attachments: [{ dataURL: "data:application/pdf;base64,abc", fileURL: "file:///tmp/a.pdf" }],
    ...patch,
  };
}

test("a week-old body becomes a snippet and drops the html", () => {
  const original = message();
  const next = cullStaleBodies({ c1: [original] }, NOW);
  const culled = next.c1![0]!;
  assert.equal(culled.isPartial, true);
  assert.equal(culled.htmlBody, undefined);
  assert.equal(culled.rawHtmlBody, undefined);
  assert.equal(culled.quotedBody, undefined);
  assert.equal(culled.signatureBody, undefined);
  assert.equal(culled.body.length, BODY_SNIPPET_CHARS + 1);
  assert.equal(culled.body.endsWith("…"), true);
  assert.equal(culled.attachments?.[0]?.dataURL, undefined);
  assert.equal(culled.attachments?.[0]?.fileURL, undefined);
});

test("recent mail, drafts, and an open thread stay whole", () => {
  const recent = message({ sentAt: new Date(NOW - 60_000).toISOString() });
  const draft = message({ isDraft: true });
  const scheduled = message({ scheduleId: "s1" });
  const open = message();
  const input = { recent: [recent], draft: [draft], scheduled: [scheduled], open: [open] };
  const next = cullStaleBodies(input, NOW, new Set(["open"]));
  assert.equal(next, input);
  assert.equal(next.recent![0], recent);
  assert.equal(next.open![0], open);
});

test("a message that is already a snippet is left as the same object", () => {
  const partial = message({
    isPartial: true,
    body: "short",
    htmlBody: undefined,
    rawHtmlBody: undefined,
    quotedBody: undefined,
    signatureBody: undefined,
    attachments: [{}],
  });
  const input = { c1: [partial] };
  assert.equal(cullStaleBodies(input, NOW), input);
});
