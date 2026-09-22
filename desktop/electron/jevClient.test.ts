import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { jevProcessEnv } from "./config.js";
import { createFileJevCache, createMemoryJevCache } from "./jevCache.js";
import { createJevClassifier, type JevTransportResponse } from "./jevClient.js";
import { JEV_MODEL, bodyHash, jevChipVisible, messageExcerpt, resolveJevApiKey } from "./jevCore.js";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): JevTransportResponse {
  return {
    status,
    headers: {
      get(name: string) {
        return headers[name.toLowerCase()] ?? null;
      },
    },
    json: async () => body,
  };
}

function sampleAnswer(priority = 3) {
  return {
    model: JEV_MODEL,
    answers: {
      tone: { type: "choice", choice: "urgent", confidence: 0.91 },
      priority: { type: "score", score: priority, confidence: 0.88 },
      needs_reply: { type: "noul", noul: 0.8 },
    },
  };
}

const message = {
  messageId: "m1",
  from: "maya@northline.co",
  subject: "Friday",
  body: "Can you actually make Friday? Don’t want to put Jordan on the spot.",
};

test("classify caches by message id and body hash and skips a second call", async () => {
  let calls = 0;
  const classifier = createJevClassifier({
    apiKey: () => "test-key",
    cache: createMemoryJevCache(),
    sleep: async () => {},
    now: () => "2026-09-21T00:00:00.000Z",
    transport: async (input) => {
      calls += 1;
      const payload = JSON.parse(String(input.init.body)) as { model?: string; state?: string };
      assert.equal(payload.model, JEV_MODEL);
      assert.match(payload.state ?? "", /From: maya@northline.co/);
      assert.equal(input.init.headers && (input.init.headers as Record<string, string>).Authorization, "Bearer test-key");
      return jsonResponse(200, sampleAnswer());
    },
  });

  const first = await classifier.classify([message]);
  assert.equal(calls, 1);
  assert.equal(first.configured, true);
  assert.equal(first.offline, false);
  assert.equal(first.insights.length, 1);
  assert.equal(first.insights[0]?.tone, "urgent");
  assert.equal(first.insights[0]?.bodyHash, bodyHash(messageExcerpt(message)));

  const second = await classifier.classify([message]);
  assert.equal(calls, 1);
  assert.equal(second.insights[0]?.messageId, "m1");

  const cached = classifier.cached([message]);
  assert.equal(cached.insights.length, 1);
  assert.equal(calls, 1);
});

test("a changed body misses the cache and classifies again", async () => {
  let calls = 0;
  const classifier = createJevClassifier({
    apiKey: () => "test-key",
    cache: createMemoryJevCache(),
    sleep: async () => {},
    transport: async () => {
      calls += 1;
      return jsonResponse(200, sampleAnswer(calls));
    },
  });
  await classifier.classify([message]);
  const next = await classifier.classify([{ ...message, body: "Sending invites today. Need a yes now." }]);
  assert.equal(calls, 2);
  assert.equal(next.insights[0]?.priority, 2);
  assert.notEqual(next.insights[0]?.bodyHash, bodyHash(messageExcerpt(message)));
});

test("429 backs off then accepts the next response", async () => {
  const waits: number[] = [];
  let calls = 0;
  const classifier = createJevClassifier({
    apiKey: () => "test-key",
    cache: createMemoryJevCache(),
    sleep: async (ms) => {
      waits.push(ms);
    },
    transport: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(429, { error: "slow down" }, { "retry-after": "2" });
      return jsonResponse(200, sampleAnswer());
    },
  });
  const result = await classifier.classify([message]);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [2000]);
  assert.equal(result.insights[0]?.tone, "urgent");
  assert.equal(result.offline, false);
});

test("network failure returns cached insights and marks offline", async () => {
  const cache = createMemoryJevCache();
  let fail = false;
  const classifier = createJevClassifier({
    apiKey: () => "test-key",
    cache,
    sleep: async () => {},
    transport: async () => {
      if (fail) throw new Error("offline");
      return jsonResponse(200, sampleAnswer());
    },
  });
  await classifier.classify([message]);
  fail = true;
  const result = await classifier.classify([
    message,
    { ...message, messageId: "m2", body: "A different note that is not cached yet." },
  ]);
  assert.equal(result.offline, true);
  assert.deepEqual(
    result.insights.map((insight) => insight.messageId),
    ["m1"],
  );
});

test("force bypasses cache and a provided excerpt wins over a truncated body", async () => {
  let calls = 0;
  let lastState = "";
  const excerpt = "Can you make Friday after the board call?";
  const classifier = createJevClassifier({
    apiKey: () => "test-key",
    cache: createMemoryJevCache(),
    sleep: async () => {},
    now: () => "2026-09-21T00:00:00.000Z",
    transport: async (input) => {
      calls += 1;
      const payload = JSON.parse(String(input.init.body)) as { state?: string };
      lastState = payload.state ?? "";
      return jsonResponse(200, sampleAnswer(calls === 1 ? 3 : 1));
    },
  });

  await classifier.classify([{ ...message, excerpt }]);
  const forced = await classifier.classify([{ ...message, excerpt, force: true, body: "x".repeat(25_000) }]);
  assert.equal(calls, 2);
  assert.match(lastState, /Can you make Friday after the board call/);
  assert.doesNotMatch(lastState, /xxxxx/);
  assert.equal(forced.insights[0]?.priority, 1);
  assert.equal(forced.insights[0]?.bodyHash, bodyHash(excerpt));
});

test("explicit classify chips stay visible when auto-classify would hide them", () => {
  assert.equal(jevChipVisible({ enabled: true, configured: true, requested: false, usable: false }), false);
  assert.equal(jevChipVisible({ enabled: true, configured: true, requested: true, usable: false }), true);
  assert.equal(jevChipVisible({ enabled: false, configured: true, requested: true, usable: true }), true);
  assert.equal(jevChipVisible({ enabled: true, configured: null, requested: false, usable: true }), false);
});

test("no key is a no-op and does not call Jev", async () => {
  let calls = 0;
  const classifier = createJevClassifier({
    apiKey: () => null,
    cache: createMemoryJevCache(),
    transport: async () => {
      calls += 1;
      return jsonResponse(200, sampleAnswer());
    },
  });
  const result = await classifier.classify([message, { ...message, messageId: "mine", sentByMe: true, body: "I sent this." }]);
  assert.equal(calls, 0);
  assert.equal(result.configured, false);
  assert.equal(result.insights.length, 0);
});

test("process env prefers TYPESAFE_API_KEY over JEV_API_KEY", () => {
  const prevTypesafe = process.env.TYPESAFE_API_KEY;
  const prevJev = process.env.JEV_API_KEY;
  try {
    delete process.env.TYPESAFE_API_KEY;
    process.env.JEV_API_KEY = "from-jev";
    const onlyJev = resolveJevApiKey({ settings: null, ...jevProcessEnv() });
    assert.equal(onlyJev.source, "jev");
    assert.equal(onlyJev.key, "from-jev");

    process.env.TYPESAFE_API_KEY = "from-typesafe";
    const both = resolveJevApiKey({ settings: null, ...jevProcessEnv() });
    assert.equal(both.source, "typesafe");
    assert.equal(both.key, "from-typesafe");

    const saved = resolveJevApiKey({ settings: "saved-secret", ...jevProcessEnv() });
    assert.equal(saved.source, "settings");
    assert.equal(saved.key, "saved-secret");
  } finally {
    if (prevTypesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = prevTypesafe;
    if (prevJev === undefined) delete process.env.JEV_API_KEY;
    else process.env.JEV_API_KEY = prevJev;
  }
});

test("file cache invalidates when the body hash changes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-jev-"));
  const file = path.join(dir, "jev-insights.json");
  const cache = createFileJevCache(file);
  const hash = bodyHash("hello");
  cache.put({
    messageId: "m1",
    bodyHash: hash,
    tone: "calm",
    toneConfidence: 0.9,
    priority: 0,
    priorityConfidence: 0.9,
    needsReply: 0.1,
    model: JEV_MODEL,
    classifiedAt: "2026-09-21T00:00:00.000Z",
  });
  assert.equal(createFileJevCache(file).get("m1", hash)?.tone, "calm");
  assert.equal(createFileJevCache(file).get("m1", bodyHash("hello!")), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
