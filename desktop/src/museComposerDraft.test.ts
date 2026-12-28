import assert from "node:assert/strict";
import test from "node:test";
import {
  MUSE_DRAFT_CHIPS,
  MUSE_POLL_INTERVAL_MS,
  buildMuseThreadContext,
  museComposerPrompt,
  museSummaryPrompt,
  parseMuseSummaryCache,
  recordMuseSummary,
  waitForMuseDraft,
} from "./museComposerDraft.ts";

const context = buildMuseThreadContext({
  subject: "Pricing",
  participants: ["dean@example.com", "dean@example.com", "ryan@example.com"],
  messages: [
    { from: "Dean", sentAt: "2026-12-27T00:00:00Z", text: "Approved." },
    { from: "Ryan", text: "x".repeat(5000) },
  ],
  summary: "Dean approved the pricing.",
});

test("context is deduped, truncated, and carries the existing summary", () => {
  assert.deepEqual(context.participants, ["dean@example.com", "ryan@example.com"]);
  assert.equal(context.messages.length, 2);
  assert.equal(context.messages[1]!.text.length, 1200);
  assert.equal(context.summary, "Dean approved the pricing.");
});

test("composer prompt is short-by-default, context-first, and streams partials", () => {
  assert.equal(MUSE_DRAFT_CHIPS[0].id, "short");
  const prompt = museComposerPrompt("", "Hi —", context);
  assert.match(prompt, /ONLY the reply text/);
  assert.match(prompt, /Do not send/);
  assert.match(prompt, /short reply: concise/);
  assert.match(prompt, /about 5 seconds/);
  assert.match(prompt, /do not read Gmail/);
  assert.match(prompt, /partial_text/);
  assert.match(prompt, /status.*streaming/);
  assert.match(prompt, /Hi —/);
});

test("summary prompt asks for a 1-2 line peek summary from context", () => {
  const prompt = museSummaryPrompt(context);
  assert.match(prompt, /1-2 line thread summary/);
  assert.match(prompt, /what I must do next/);
  assert.match(prompt, /do not read Gmail/);
  assert.match(prompt, /partial_text/);
});

test("waitForMuseDraft polls at 500ms by default and streams cumulative partials", async () => {
  assert.equal(MUSE_POLL_INTERVAL_MS, 500);
  const sleeps: number[] = [];
  const partials: string[] = [];
  let calls = 0;
  const text = await waitForMuseDraft(
    async () => {
      calls += 1;
      if (calls === 1) return { ok: true, status: "pending" as const };
      if (calls === 2) return { ok: true, status: "streaming" as const, partialText: "Hi," };
      if (calls === 3) return { ok: true, status: "streaming" as const, partialText: "Hi, Tuesday" };
      return { ok: true, status: "done" as const, text: " Hi, Tuesday works. " };
    },
    { sleep: async (ms) => { sleeps.push(ms); }, onPartial: (p) => partials.push(p) },
  );
  assert.equal(text, "Hi, Tuesday works.");
  assert.deepEqual(partials, ["Hi,", "Hi, Tuesday"]);
  assert.deepEqual(sleeps, [500, 500, 500]);
});

test("waitForMuseDraft surfaces errors", async () => {
  await assert.rejects(
    waitForMuseDraft(async () => ({ ok: false, error: "nope" }), { sleep: async () => {} }),
    /nope/,
  );
});

test("summary cache round-trips and drops junk", () => {
  const cache = recordMuseSummary({}, "c1", { summary: "Waiting on Dean.", generatedAt: 1, lastMessageID: "m1" });
  assert.deepEqual(parseMuseSummaryCache(JSON.stringify(cache)), cache);
  assert.deepEqual(parseMuseSummaryCache("not json"), {});
  assert.deepEqual(parseMuseSummaryCache(JSON.stringify({ c2: { summary: "" } })), {});
});
