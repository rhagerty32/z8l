import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReactionRfc822,
  findReactionEmoji,
  parseReactionJson,
  singleInReplyTo,
  snippetLooksLikeReaction,
} from "./emailReaction.js";
import { mapThreads } from "./gmailMap.js";
import type { GmailPayload, GmailThread } from "./gmailApi.js";

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

function split(raw: Buffer) {
  const text = raw.toString("utf8");
  const cut = text.indexOf("\r\n\r\n");
  const head = text.slice(0, cut);
  const body = text.slice(cut + 4);
  const headers = new Map<string, string>();
  for (const line of head!.split("\r\n")) {
    const i = line.indexOf(": ");
    headers.set(line.slice(0, i), line.slice(i + 2));
  }
  return { headers, body: body! };
}

function parts(body: string) {
  const boundary = /--(z8l_reaction_\w+)/.exec(body)![1]!;
  return body
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((chunk) => {
      const [head, data] = chunk.replace(/^\r\n/, "").split("\r\n\r\n");
      return { type: /Content-Type: ([^;\r\n]+)/.exec(head!)![1]!, text: Buffer.from(data!.replace(/\r\n/g, ""), "base64").toString("utf8") };
    });
}

test("the reaction email matches Gmail's format: plain, reaction json, html, In-Reply-To one id", () => {
  const raw = buildReactionRfc822({
    fromName: "Ryan",
    fromEmail: "ryan@example.com",
    to: ["marco@example.com"],
    cc: [],
    subject: "Hotel Alba quote",
    emoji: "👍",
    inReplyTo: "<target@example.com>",
  });
  const { headers, body } = split(raw);
  assert.match(headers.get("Content-Type")!, /^multipart\/alternative; boundary="z8l_reaction_/);
  assert.equal(headers.get("In-Reply-To"), "<target@example.com>");
  assert.equal(headers.get("References"), "<target@example.com>");
  assert.equal(headers.get("Subject"), "Re: Hotel Alba quote");
  const list = parts(body);
  assert.deepEqual(list.map((p) => p.type), ["text/plain", "text/vnd.google.email-reaction+json", "text/html"]);
  assert.deepEqual(JSON.parse(list[1]!.text), { version: 1, emoji: "👍" });
  assert.match(list[0]!.text, /^👍\n\nRyan reacted via z8l$/);
  assert.match(list[2]!.text, /👍/);
});

test("references keep the earlier chain and end with the target", () => {
  const raw = buildReactionRfc822({
    fromName: "",
    fromEmail: "me@example.com",
    to: ["a@example.com"],
    cc: ["b@example.com"],
    subject: "Re: x",
    emoji: "❤️",
    inReplyTo: "c@x",
    references: "<a@x> <b@x>",
  });
  const { headers } = split(raw);
  assert.equal(headers.get("References"), "<a@x> <b@x> <c@x>");
  assert.equal(headers.get("Subject"), "Re: x");
  assert.equal(headers.get("Cc"), "b@example.com");
});

test("the builder refuses a non-emoji or a missing target", () => {
  const base = { fromName: "", fromEmail: "me@x", to: ["a@x"], cc: [], subject: "s", inReplyTo: "t@x" };
  assert.throws(() => buildReactionRfc822({ ...base, emoji: "A" }));
  assert.throws(() => buildReactionRfc822({ ...base, emoji: "👍👍" }));
  assert.throws(() => buildReactionRfc822({ ...base, emoji: "👍", inReplyTo: "" }));
});

test("reaction JSON validation follows Gmail's checks", () => {
  assert.equal(parseReactionJson('{"version":1,"emoji":"👍"}'), "👍");
  assert.equal(parseReactionJson('{ "emoji": "👍🏽", "version": 1 }'), "👍🏽");
  assert.equal(parseReactionJson('{"version":"1","emoji":"👍"}'), null);
  assert.equal(parseReactionJson('{"version":2,"emoji":"👍"}'), null);
  assert.equal(parseReactionJson('{"emoji":"👍"}'), null);
  assert.equal(parseReactionJson('{"version":1,"emoji":""}'), null);
  assert.equal(parseReactionJson('{"version":1,"emoji":"👍🎉"}'), null);
  assert.equal(parseReactionJson('{"version":1,"emoji":"👍",}'), null);
});

test("In-Reply-To must be a single id", () => {
  assert.equal(singleInReplyTo("<a@x>"), "a@x");
  assert.equal(singleInReplyTo("a@x"), "a@x");
  assert.equal(singleInReplyTo("<a@x> <b@x>"), undefined);
  assert.equal(singleInReplyTo(""), undefined);
});

test("the snippet fallback recognises Gmail's reaction text", () => {
  assert.equal(snippetLooksLikeReaction("👍 Marco reacted via Gmail"), "👍");
  assert.equal(snippetLooksLikeReaction("❤️ Ryan reacted via z8l"), "❤️");
  assert.equal(snippetLooksLikeReaction("Sounds good, thanks"), null);
});

function reactionPayload(emoji: string): GmailPayload {
  return {
    mimeType: "multipart/alternative",
    headers: [],
    parts: [
      { mimeType: "text/plain", body: { data: b64(`${emoji}\n\nMarco reacted via Gmail`) } },
      { mimeType: "text/vnd.google.email-reaction+json", body: { data: b64(JSON.stringify({ version: 1, emoji })) } },
      { mimeType: "text/html", body: { data: b64(`<p>${emoji}</p>`) } },
    ],
  };
}

const h = (name: string, value: string) => ({ name, value });

function thread(): GmailThread {
  return {
    id: "t1",
    messages: [
      {
        id: "m1",
        threadId: "t1",
        labelIds: ["INBOX"],
        internalDate: "1000",
        payload: {
          mimeType: "text/plain",
          headers: [h("From", "Marco <marco@example.com>"), h("To", "me@example.com"), h("Subject", "Quote"), h("Message-ID", "<m1@x>")],
          body: { data: b64("Here is the quote.") },
        },
      },
      {
        id: "m2",
        threadId: "t1",
        labelIds: ["INBOX", "UNREAD"],
        internalDate: "2000",
        snippet: "👍 Marco reacted via Gmail",
        payload: {
          ...reactionPayload("👍"),
          headers: [
            h("From", "Marco <marco@example.com>"),
            h("To", "me@example.com"),
            h("Subject", "Re: Quote"),
            h("Message-ID", "<m2@x>"),
            h("In-Reply-To", "<m1@x>"),
          ],
        },
      },
    ],
  };
}

test("findReactionEmoji reads the reaction part inside multipart/alternative", () => {
  assert.equal(findReactionEmoji(reactionPayload("🎉")), "🎉");
  assert.equal(findReactionEmoji({ mimeType: "text/plain", body: { data: b64("hi") } }), null);
});

test("a full sync marks the reaction email and leaves the thread read when only the reaction is unread", () => {
  const mapped = mapThreads([thread()], "me@example.com", false);
  const list = Object.values(mapped.messages)[0]!;
  assert.equal(list.length, 2);
  assert.equal(list[0]!.reaction?.emoji, undefined);
  assert.equal(list[1]!.reaction?.emoji, "👍");
  assert.equal(list[1]!.reaction?.to, "m1@x");
  assert.equal(mapped.conversations[0]!.unread, false);
  assert.equal(mapped.conversations[0]!.lastMessageAt, list[0]!.sentAt);
});

test("a metadata sync recognises the reaction from its snippet and In-Reply-To", () => {
  const t = thread();
  for (const m of t.messages!) {
    m.payload = { mimeType: m.payload!.mimeType, headers: m.payload!.headers };
  }
  t.messages![0]!.snippet = "Here is the quote.";
  const mapped = mapThreads([t], "me@example.com", true);
  const list = Object.values(mapped.messages)[0]!;
  assert.equal(list[1]!.reaction?.emoji, "👍");
  assert.equal(mapped.conversations[0]!.unread, false);
});

test("a real unread reply still marks the thread unread", () => {
  const t = thread();
  t.messages!.push({
    id: "m3",
    threadId: "t1",
    labelIds: ["INBOX", "UNREAD"],
    internalDate: "3000",
    payload: { mimeType: "text/plain", headers: [h("From", "Marco <marco@example.com>"), h("Message-ID", "<m3@x>")], body: { data: b64("One more thing") } },
  });
  const mapped = mapThreads([t], "me@example.com", false);
  assert.equal(mapped.conversations[0]!.unread, true);
});
