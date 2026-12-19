import assert from "node:assert/strict";
import test from "node:test";
import { messageNeedsWarm, threadNeedsWarm, threadPaneMode, threadTextReady } from "./threadWarm.ts";

test("a snippet, a cid image, or html without the raw body still needs a warm", () => {
  assert.equal(messageNeedsWarm({ isPartial: true }), true);
  assert.equal(messageNeedsWarm({ htmlBody: "<p>Hi</p>", rawHtmlBody: "<p>Hi</p><img src='cid:a'>" }), true);
  assert.equal(
    messageNeedsWarm({
      htmlBody: "<p>Hi</p>",
      rawHtmlBody: '<p>Hi</p><img alt="cid:image002.png@01DA" src="z8l-blob://local/abc.png">',
    }),
    false,
  );
  assert.equal(messageNeedsWarm({ htmlBody: "<p>Hi</p>" }), true);
  assert.equal(messageNeedsWarm({ htmlBody: "<p>Hi</p>", rawHtmlBody: "<p>Hi</p>" }), false);
});

test("an empty thread needs a warm, and a full text thread does not", () => {
  assert.equal(threadNeedsWarm(undefined), true);
  assert.equal(threadNeedsWarm([]), true);
  assert.equal(threadNeedsWarm([{ htmlBody: "<p>Hi</p>", rawHtmlBody: "<p>Hi</p>" }]), false);
  assert.equal(threadNeedsWarm([{ isPartial: true }]), true);
});

test("text is ready when nothing is still a snippet", () => {
  assert.equal(threadTextReady([{ isPartial: true }], { gmailThreadID: "t" }), false);
  assert.equal(threadTextReady([{ isPartial: false }], { gmailThreadID: "t" }), true);
  assert.equal(threadTextReady([], { gmailThreadID: "t" }), false);
  assert.equal(threadTextReady([], {}), true);
  assert.equal(threadTextReady([{ isPartial: true }], { forkParentID: "parent" }), true);
});

test("an unsent draft snippet does not hide messages already on screen", () => {
  const sent = { isPartial: false };
  const draft = { isPartial: true, isDraft: true };
  assert.equal(threadTextReady([sent, draft], { gmailThreadID: "t" }), true);
  assert.equal(threadTextReady([draft], { gmailThreadID: "t" }), true);
  assert.equal(
    threadTextReady([{ isPartial: true }, draft], { gmailThreadID: "t" }),
    false,
  );
  assert.equal(
    threadTextReady([{ isPartial: true, isDraft: true, scheduledAt: "2026-12-20T15:00:00Z" }], { gmailThreadID: "t" }),
    false,
  );
});

test("the pane shows a skeleton until the text is ready, then the thread", () => {
  assert.equal(threadPaneMode(false, false), "skeleton");
  assert.equal(threadPaneMode(true, false), "thread");
  assert.equal(threadPaneMode(false, true), "thread");
});
