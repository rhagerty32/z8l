import assert from "node:assert/strict";
import test from "node:test";
import { findBodyUnsubscribeLink, unsubscribeHint, unsubscribeTarget } from "./unsubscribeLinks.ts";
import type { Message, Person } from "./types.ts";

function message(id: string, from: string, extra: Partial<Message> = {}): Message {
  return { id, conversationID: "c1", from, sentAt: "2026-11-01T10:00:00Z", body: "", recipientEmails: ["me@example.com"], attachments: [], ...extra };
}

const people: Record<string, Person> = {
  "news@acme.com": { name: "Acme News", email: "news@acme.com", initials: "AN", color: "blue" },
};

test("body link detection finds unsubscribe and preference links, skips unsafe ones", () => {
  assert.equal(findBodyUnsubscribeLink('<p>Hi</p><a href="https://acme.com/u?x=1&amp;y=2">Unsubscribe</a>'), "https://acme.com/u?x=1&y=2");
  assert.equal(findBodyUnsubscribeLink('<a href="https://acme.com/prefs">Manage your email preferences</a>'), "https://acme.com/prefs");
  assert.equal(findBodyUnsubscribeLink('<a href="https://acme.com/opt-out">here</a>'), "https://acme.com/opt-out");
  assert.equal(findBodyUnsubscribeLink('<a href="javascript:alert(1)">Unsubscribe</a>'), undefined);
  assert.equal(findBodyUnsubscribeLink('<a href="https://acme.com/shop">Shop now</a>'), undefined);
  assert.equal(findBodyUnsubscribeLink(undefined), undefined);
});

test("target prefers the newest header offer, then falls back to a body link", () => {
  const headerOffer = message("m2", "news@acme.com", { unsubscribe: { oneClick: true, https: "https://acme.com/u" } });
  const target = unsubscribeTarget([message("m1", "news@acme.com"), headerOffer], people, "me@example.com");
  assert.equal(target?.via, "header");
  assert.equal(target?.how, "one-click");
  assert.equal(target?.sender, "Acme News");
  assert.equal(target?.messageID, "m2");
  assert.match(unsubscribeHint(target!), /One click/);

  const body = message("m3", "news@acme.com", { htmlBody: '<a href="https://acme.com/unsub">Unsubscribe</a>' });
  const viaBody = unsubscribeTarget([body], people, "me@example.com");
  assert.equal(viaBody?.via, "body");
  assert.equal(viaBody?.bodyLink, "https://acme.com/unsub");
  assert.equal(viaBody?.how, "browser");

  const mailto = unsubscribeTarget([message("m4", "x@y.com", { unsubscribe: { oneClick: false, mailto: "mailto:u@y.com" } })], {}, undefined);
  assert.equal(mailto?.how, "email");
  assert.equal(mailto?.sender, "x@y.com");
});

test("no target for my own messages, drafts, or plain mail", () => {
  const mine = message("m1", "me@example.com", { unsubscribe: { oneClick: true, https: "https://acme.com/u" } });
  const draft = message("m2", "news@acme.com", { isDraft: true, unsubscribe: { oneClick: true, https: "https://acme.com/u" } });
  assert.equal(unsubscribeTarget([mine, draft], people, "me@example.com"), null);
  assert.equal(unsubscribeTarget([message("m5", "friend@x.com", { htmlBody: "<p>lunch?</p>" })], people, "me@example.com"), null);
});
