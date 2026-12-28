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

function partial(id: string, sentAt: string, unread = false): Message {
  return {
    id,
    conversationID: "c1",
    from: "ana@example.com",
    sentAt,
    body: "snippet",
    recipientEmails: ["me@example.com"],
    attachments: [],
    isPartial: true,
    unread,
    gmailMessageID: `g-${id}`,
  };
}

test("a metadata sync adds a new reply to a thread with a full body instead of dropping it", () => {
  const existing = [{ ...message("m1", "<p>hi</p>"), gmailMessageID: "g-m1", unread: true }];
  const incoming = [partial("m1", "2026-12-10T21:35:00.000Z", false), partial("m2", "2026-12-11T09:00:00.000Z", true)];
  const merged = mergeMessages(existing, incoming, false);
  assert.deepEqual(merged.map((m) => m.id), ["m1", "m2"]);
  // The stored full body survives the metadata copy; its flags still update.
  assert.equal(merged[0]!.htmlBody, "<p>hi</p>");
  assert.equal(merged[0]!.isPartial, false);
  assert.equal(merged[0]!.unread, false);
  assert.equal(merged[1]!.unread, true);
});

test("non-replace merge is an upsert: stored messages the fetch omits are kept", () => {
  const existing = [partial("m1", "2026-12-10T00:00:00.000Z"), partial("m2", "2026-12-11T00:00:00.000Z")];
  const merged = mergeMessages(existing, [partial("m3", "2026-12-12T00:00:00.000Z")], false);
  assert.deepEqual(merged.map((m) => m.id), ["m1", "m2", "m3"]);
});

test("replace merge is a snapshot: absent messages are gone, duplicates collapse", () => {
  const existing = [partial("m1", "2026-12-10T00:00:00.000Z"), partial("m2", "2026-12-11T00:00:00.000Z")];
  const incoming = [partial("m2", "2026-12-11T00:00:00.000Z", true), partial("m2", "2026-12-11T00:00:00.000Z", false)];
  const merged = mergeMessages(existing, incoming, true);
  assert.deepEqual(merged.map((m) => m.id), ["m2"]);
  assert.equal(merged[0]!.unread, false, "last duplicate wins");
});
