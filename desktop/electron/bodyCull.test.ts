import assert from "node:assert/strict";
import test from "node:test";
import {
  BODY_KEEP_MS,
  BODY_SNIPPET_CHARS,
  cullStaleBodies,
  newestInboxThreadIDs,
  NEWEST_INBOX_BODY_KEEP,
  type CullableMessage,
} from "./bodyCull.js";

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

test("the newest inbox threads are kept even when they are older than a week", () => {
  const conv = (id: string, at: string, mailbox = "inbox") => ({ id, mailbox, lastMessageAt: at });
  const conversations = [
    conv("old", "2026-01-01T00:00:00Z"),
    conv("new", "2026-12-08T11:00:00Z"),
    conv("mid", "2026-12-07T00:00:00Z"),
    conv("archived", "2026-12-08T12:00:00Z", "archive"),
  ];
  assert.deepEqual(newestInboxThreadIDs(conversations, 2), ["new", "mid"]);
  assert.ok(NEWEST_INBOX_BODY_KEEP >= 20);
  const keep = new Set(newestInboxThreadIDs(conversations, 2));
  const original = message();
  const next = cullStaleBodies({ new: [original], old: [message()] }, NOW, keep);
  assert.equal(next.new![0], original);
  assert.equal(next.old![0]!.isPartial, true);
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

test("threshold prune snippets a young body but never drafts, scheduled, or unread (issue #138)", async () => {
  const { pruneThreadBodies, heavyBodyBytes } = await import("./bodyCull.js");
  const young = message({ sentAt: new Date(NOW - 60_000).toISOString() });
  const draft = message({ isDraft: true });
  const scheduled = message({ scheduleId: "s1" });
  const unread = message({ unread: true });
  const result = pruneThreadBodies([young, draft, scheduled, unread]);
  assert.equal(result.changed, true);
  assert.equal(result.messages[0]!.isPartial, true);
  assert.equal(result.messages[0]!.htmlBody, undefined);
  assert.equal(result.messages[1], draft);
  assert.equal(result.messages[2], scheduled);
  assert.equal(result.messages[3], unread);
  assert.equal(result.freedBytes, heavyBodyBytes(young));
  assert.ok(result.freedBytes > 0);
});
