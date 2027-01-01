import assert from "node:assert/strict";
import test from "node:test";
import { completeAnthropic } from "./anthropic.js";
import type { AiFetch } from "./http.js";

test("Anthropic completions read text blocks", async () => {
  const fetchImpl: AiFetch = async () =>
    new Response(
      JSON.stringify({ content: [{ type: "text", text: '{"kind":"followup","body":"Hello","signOff":""}' }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  const raw = await completeAnthropic({
    key: "sk-ant-abcdefghijklmnopqrstuvwxyz",
    model: "claude-haiku-4-5",
    prompt: "synthetic",
    mode: "suggest",
    fetchImpl,
  });
  assert.match(raw, /Hello/);
});

test("Anthropic 429 is rate limited", async () => {
  const fetchImpl: AiFetch = async () =>
    new Response(JSON.stringify({ error: { type: "rate_limit_error" } }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    });
  await assert.rejects(
    () =>
      completeAnthropic({
        key: "sk-ant-abcdefghijklmnopqrstuvwxyz",
        model: "claude-haiku-4-5",
        prompt: "x",
        mode: "suggest",
        fetchImpl,
      }),
    (error: Error & { code?: string }) => error.code === "rate_limited",
  );
});
