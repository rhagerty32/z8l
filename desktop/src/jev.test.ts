import assert from "node:assert/strict";
import test from "node:test";
import {
  JEV_CONFIDENCE_MIN,
  TONE_WEIGHT,
  bodyHash,
  computeUnreadMessageIDs,
  insightForMessage,
  insightUsable,
  isJevClassifiable,
  jevChipVisible,
  latestPerSender,
  messageExcerpt,
  normalizePriority,
  orderThreadMessages,
  parseJevResponse,
  rankInsight,
  resolveJevApiKey,
  type JevTone,
} from "../electron/jevCore.ts";

test("API key order is settings, then TYPESAFE_API_KEY, then JEV_API_KEY", () => {
  const settings = resolveJevApiKey({
    settings: "  saved-secret  ",
    typesafeApiKey: "from-typesafe",
    jevApiKey: "from-jev",
  });
  assert.equal(settings.source, "settings");
  assert.equal(settings.key, "saved-secret");

  const typesafe = resolveJevApiKey({
    settings: "   ",
    typesafeApiKey: "from-typesafe",
    jevApiKey: "from-jev",
  });
  assert.equal(typesafe.source, "typesafe");
  assert.equal(typesafe.key, "from-typesafe");

  const jev = resolveJevApiKey({
    settings: null,
    typesafeApiKey: "",
    jevApiKey: "from-jev",
  });
  assert.equal(jev.source, "jev");
  assert.equal(jev.key, "from-jev");

  assert.deepEqual(resolveJevApiKey({ settings: "REPLACE_ME", typesafeApiKey: "YOUR_CLIENT_ID", jevApiKey: "  " }), {
    key: null,
    source: null,
  });
});

test("rank mixes normalized priority, needs_reply, and tone weight", () => {
  const tone: JevTone = "urgent";
  const priority = 2;
  const needsReply = 0.5;
  const rank = rankInsight({ priority, needsReply, tone });
  const expected = 0.55 * normalizePriority(priority) + 0.3 * needsReply + 0.15 * TONE_WEIGHT[tone];
  assert.equal(rank, expected);
  assert.ok(rankInsight({ priority: 3, needsReply: 1, tone: "angry" }) > rank);
  assert.equal(normalizePriority(0), 0);
  assert.equal(normalizePriority(3), 1);
  assert.equal(normalizePriority(9), 1);
});

test("low confidence is not usable", () => {
  assert.equal(insightUsable({ toneConfidence: JEV_CONFIDENCE_MIN, priorityConfidence: JEV_CONFIDENCE_MIN }), true);
  assert.equal(insightUsable({ toneConfidence: JEV_CONFIDENCE_MIN - 0.01, priorityConfidence: 1 }), false);
  assert.equal(insightUsable({ toneConfidence: 1, priorityConfidence: 0.2 }), false);
});

test("a usable insight stays on the chip when the excerpt hash is in flight", () => {
  const insight = {
    messageId: "m1",
    bodyHash: bodyHash("Can you make Friday?"),
    tone: "urgent" as JevTone,
    toneConfidence: 0.9,
    priority: 2,
    priorityConfidence: 0.9,
    needsReply: 0.8,
    model: "jev",
    classifiedAt: "2026-09-21T00:00:00.000Z",
  };
  const cache = new Map([["m1", insight]]);
  const matched = insightForMessage({ id: "m1", body: "Can you make Friday?" }, cache);
  assert.equal(matched?.tone, "urgent");
  const stale = insightForMessage({ id: "m1", body: "Can you make Friday? Updated time." }, cache);
  assert.equal(stale?.tone, "urgent");
  const weak = {
    ...insight,
    toneConfidence: 0.1,
    priorityConfidence: 0.1,
  };
  assert.equal(
    insightForMessage({ id: "m1", body: "different" }, new Map([["m1", weak]])),
    null,
  );
  assert.equal(
    insightForMessage({ id: "m1", body: "different" }, new Map([["m1", weak]]), { holdStale: true })?.tone,
    "urgent",
  );
});

test("explicit classify shows a chip even when auto-classify would hide it", () => {
  assert.equal(jevChipVisible({ enabled: true, configured: true, requested: false, usable: false }), false);
  assert.equal(jevChipVisible({ enabled: true, configured: true, requested: true, usable: false }), true);
  assert.equal(jevChipVisible({ enabled: false, configured: true, requested: true, usable: true }), true);
  assert.equal(jevChipVisible({ enabled: true, configured: null, requested: false, usable: true }), false);
  assert.equal(jevChipVisible({ enabled: true, configured: true, requested: false, usable: true }), true);
});

test("prioritized order swaps unread slots and leaves read messages in place", () => {
  const messages = [
    { id: "a", sentAt: "2026-09-21T10:00:00.000Z" },
    { id: "b", sentAt: "2026-09-21T11:00:00.000Z" },
    { id: "c", sentAt: "2026-09-21T12:00:00.000Z" },
    { id: "d", sentAt: "2026-09-21T13:00:00.000Z" },
  ];
  const unread = new Set(["b", "d"]);
  const ranked = new Map([
    ["b", { usable: true, rank: 0.2 }],
    ["d", { usable: true, rank: 0.9 }],
  ]);
  const lifted = orderThreadMessages(messages, unread, ranked, "prioritized");
  assert.deepEqual(
    lifted.messages.map((message) => message.id),
    ["a", "d", "c", "b"],
  );
  assert.equal(lifted.reordered, true);

  const chrono = orderThreadMessages(messages, unread, ranked, "chronological");
  assert.deepEqual(
    chrono.messages.map((message) => message.id),
    ["a", "b", "c", "d"],
  );
  assert.equal(chrono.reordered, false);
});

test("a low-confidence unread message stays in its chronological slot", () => {
  const messages = [
    { id: "a", sentAt: "2026-09-21T10:00:00.000Z" },
    { id: "b", sentAt: "2026-09-21T11:00:00.000Z" },
    { id: "c", sentAt: "2026-09-21T12:00:00.000Z" },
  ];
  const ranked = new Map([
    ["a", { usable: false, rank: 0.1 }],
    ["b", { usable: true, rank: 0.2 }],
    ["c", { usable: true, rank: 0.9 }],
  ]);
  const ordered = orderThreadMessages(messages, new Set(["a", "b", "c"]), ranked, "prioritized");
  assert.deepEqual(
    ordered.messages.map((message) => message.id),
    ["a", "c", "b"],
  );
  const alone = orderThreadMessages(messages, new Set(["a", "c"]), new Map([["c", { usable: true, rank: 0.9 }]]), "prioritized");
  assert.deepEqual(
    alone.messages.map((message) => message.id),
    ["a", "b", "c"],
  );
  assert.equal(alone.reordered, false);
});

test("excerpt strips html, quotes, and signatures and the hash follows the text", () => {
  const excerpt = messageExcerpt({
    body: "",
    htmlBody: "<p>Hello <b>there</b></p><p>On Friday, Maya wrote:</p><blockquote>old</blockquote>",
    quotedBody: "On Friday, Maya wrote:\nold",
    signatureBody: "Maya Chen",
  });
  assert.match(excerpt, /Hello there/);
  assert.doesNotMatch(excerpt, /<p>|old|Maya Chen/);
  const plain = messageExcerpt({
    body: "Can you make Friday?\n\n> previous note\n-- \nMaya Chen\nDirector",
    signatureBody: "Maya Chen\nDirector",
  });
  assert.equal(plain, "Can you make Friday?");
  assert.notEqual(bodyHash(plain), bodyHash(`${plain}!`));
  assert.equal(
    messageExcerpt({ body: "Connecting us with him would be great. We&#39;ve put in two requests." }),
    "Connecting us with him would be great. We've put in two requests.",
  );
});

test("unread ids prefer per-message stamps and ignore mail you sent", () => {
  const messages = [
    { id: "a", from: "maya@northline.co", sentAt: "2026-09-21T10:00:00.000Z", unread: false },
    { id: "b", from: "ryan@z8l.app", sentAt: "2026-09-21T11:00:00.000Z", unread: true },
    { id: "c", from: "jordan@northline.co", sentAt: "2026-09-21T12:00:00.000Z", unread: true },
    { id: "d", from: "priya@northline.co", sentAt: "2026-09-21T13:00:00.000Z", unread: true },
  ];
  assert.deepEqual(computeUnreadMessageIDs({ unread: true }, messages, "ryan@z8l.app"), ["c", "d"]);
});

test("classifiable mail is not a draft and has an excerpt", () => {
  assert.equal(isJevClassifiable({ from: "maya@northline.co", body: "Can you make Friday?" }), true);
  assert.equal(isJevClassifiable({ from: "ryan@z8l.app", body: "On my way." }), true);
  assert.equal(isJevClassifiable({ from: "maya@northline.co", body: "Draft body", isDraft: true }), false);
  assert.equal(isJevClassifiable({ from: "maya@northline.co", body: "   " }), false);
});

test("latest per sender keeps one message each, newest by sentAt", () => {
  const messages = [
    { id: "a", from: "maya@northline.co", sentAt: "2026-09-21T10:00:00.000Z", body: "first" },
    { id: "b", from: "jordan@northline.co", sentAt: "2026-09-21T11:00:00.000Z", body: "hey" },
    { id: "c", from: "Maya@northline.co", sentAt: "2026-09-21T12:00:00.000Z", body: "second" },
    { id: "d", from: "jordan@northline.co", sentAt: "2026-09-21T13:00:00.000Z", isDraft: true, body: "draft" },
    { id: "e", from: "priya@northline.co", sentAt: "2026-09-21T09:00:00.000Z", body: "early" },
  ];
  assert.deepEqual(
    latestPerSender(messages).map((message) => message.id),
    ["e", "b", "c"],
  );
});

test("unstamped unread threads use the incoming tail", () => {
  const messages = [
    { id: "a", from: "maya@northline.co", sentAt: "2026-09-21T10:00:00.000Z" },
    { id: "b", from: "ryan@z8l.app", sentAt: "2026-09-21T11:00:00.000Z" },
    { id: "c", from: "jordan@northline.co", sentAt: "2026-09-21T12:00:00.000Z" },
  ];
  assert.deepEqual(computeUnreadMessageIDs({ unread: true }, messages, "ryan@z8l.app"), ["c"]);
  assert.deepEqual(computeUnreadMessageIDs({ unread: false }, messages, "ryan@z8l.app"), []);
});

test("parseJevResponse drops a low-shape payload", () => {
  const parsed = parseJevResponse(
    {
      model: "jev-1.13.0",
      answers: {
        tone: { type: "choice", choice: "calm", confidence: 0.2 },
        priority: { type: "score", score: 1.2, confidence: 0.7 },
        needs_reply: { type: "noul", noul: 1.4 },
      },
    },
    "m1",
    "abc",
    "2026-09-21T00:00:00.000Z",
  );
  assert.equal(parsed?.tone, "calm");
  assert.equal(parsed?.needsReply, 1);
  assert.equal(parsed?.priority, 1.2);
  assert.equal(parseJevResponse({ answers: { tone: { type: "choice", choice: "nope" } } }, "m", "h", "t"), null);
});
