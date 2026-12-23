import assert from "node:assert/strict";
import test from "node:test";
import { mergeMessages } from "./messageMerge.js";
import type { Message } from "./types.js";

function message(id: string, html: string): Message {
  return {
    id,
    conversationID: "c1",
    from: "ana@example.com",
    sentAt: "2026-12-10T21:35:00.000Z",
    body: "Could you help me with this?",
    recipientEmails: ["me@example.com"],
    attachments: [],
    isPartial: false,
    htmlBody: html,
    rawHtmlBody: html,
  };
}

test("alt cid with a resolved blob src accepts the newer HTML", () => {
  const prev = message("m1", '<p>Could you help me with this?</p><img alt="shot" src="z8l-blob://local/abc.png">');
  const next = message(
    "m1",
    '<p>Could you help me with this?</p><img alt="cid:image002.png@01DA" src="z8l-blob://local/def.png">',
  );
  const merged = mergeMessages([prev], [next], true)[0]!;
  assert.match(merged.htmlBody ?? "", /z8l-blob:\/\/local\/def\.png/);
  assert.match(merged.rawHtmlBody ?? "", /cid:image002\.png@01DA/);
});

test("a later pass whose src is still cid keeps HTML whose images already resolved", () => {
  const prev = message("m1", '<p>Could you help me with this?</p><img src="z8l-blob://local/abc.png">');
  const next = message("m1", '<p>Could you help me with this?</p><img src="cid:image002.png@01DA">');
  const merged = mergeMessages([prev], [next], true)[0]!;
  assert.match(merged.htmlBody ?? "", /z8l-blob:\/\/local\/abc\.png/);
  assert.doesNotMatch(merged.htmlBody ?? "", /src="cid:/);
});
