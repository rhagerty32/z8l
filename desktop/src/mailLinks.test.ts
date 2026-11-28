import assert from "node:assert/strict";
import test from "node:test";
import { canCopyThreadLink, cleanMessageID, latestLinkableMessage, messageLink, threadLink } from "./mailLinks.ts";
import type { Message } from "./types.ts";

function message(id: string, sentAt: string, extra: Partial<Message> = {}): Message {
  return { id, conversationID: "c1", from: "a@b.co", sentAt, body: "", recipientEmails: [], attachments: [], ...extra };
}

test("thread link uses the all-mail route and the Gmail thread id", () => {
  assert.equal(threadLink("18c2f3a9b7d4e510"), "https://mail.google.com/mail/u/0/#all/18c2f3a9b7d4e510");
  assert.equal(threadLink("  18c2f3a9b7d4e510 "), "https://mail.google.com/mail/u/0/#all/18c2f3a9b7d4e510");
});

test("thread link refuses ids that could break the hash route", () => {
  for (const bad of [undefined, null, "", "  ", "a/b", "a b", "x#y", "a?b", "../x", "é"]) {
    assert.equal(threadLink(bad), null, JSON.stringify(bad));
  }
});

test("message link encodes the Message-ID and strips angle brackets", () => {
  assert.equal(
    messageLink("<CAF+x=y_z@mail.gmail.com>"),
    "https://mail.google.com/mail/u/0/#search/rfc822msgid:CAF%2Bx%3Dy_z%40mail.gmail.com",
  );
  assert.equal(
    messageLink("abc123@example.com"),
    "https://mail.google.com/mail/u/0/#search/rfc822msgid:abc123%40example.com",
  );
});

test("message link encodes characters that encodeURIComponent leaves alone", () => {
  const url = messageLink("a!b'c(d)e*f@x.io")!;
  assert.equal(url, "https://mail.google.com/mail/u/0/#search/rfc822msgid:a%21b%27c%28d%29e%2Af%40x.io");
  assert.ok(!/[!'()*]/.test(url.split("rfc822msgid:")[1]));
});

test("message link keeps unicode, slashes and hashes inside the id from leaking into the route", () => {
  const url = messageLink("<a/b#c?d&e=f@host.example>")!;
  const tail = url.split("#search/")[1];
  assert.equal(tail, "rfc822msgid:a%2Fb%23c%3Fd%26e%3Df%40host.example");
  assert.equal(messageLink("é@x.io"), "https://mail.google.com/mail/u/0/#search/rfc822msgid:%C3%A9%40x.io");
});

test("message link is null for a missing or malformed id", () => {
  for (const bad of [undefined, null, "", "  ", "<>", "a b@x", "<a>b@x>"]) {
    assert.equal(messageLink(bad), null, JSON.stringify(bad));
  }
  assert.equal(cleanMessageID(" <x@y> "), "x@y");
});

test("a round trip through decodeURIComponent returns the original id", () => {
  const id = "CAK=Qw+9_x/Z@mail.gmail.com";
  const tail = messageLink(id)!.split("rfc822msgid:")[1];
  assert.equal(decodeURIComponent(tail), id);
});

test("latest linkable message skips drafts and scheduled sends", () => {
  const list = [
    message("a", "2026-11-01T10:00:00Z"),
    message("b", "2026-11-02T10:00:00Z"),
    message("c", "2026-11-03T10:00:00Z", { isDraft: true }),
    message("d", "2026-11-04T10:00:00Z", { scheduledAt: "2026-11-05T10:00:00Z" }),
  ];
  assert.equal(latestLinkableMessage(list)?.id, "b");
  assert.equal(latestLinkableMessage([]), null);
});

test("forks have no Gmail thread of their own, so no thread link", () => {
  assert.equal(canCopyThreadLink({ gmailThreadID: "18c2f3a9b7d4e510" }), true);
  assert.equal(canCopyThreadLink({ gmailThreadID: "18c2f3a9b7d4e510", forkParentID: "p" }), false);
  assert.equal(canCopyThreadLink({}), false);
  assert.equal(canCopyThreadLink(undefined), false);
});
