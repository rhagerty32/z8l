import assert from "node:assert/strict";
import test from "node:test";
import { completeOpenAi, parseDraftJson, testOpenAiKey } from "./openai.js";
import type { AiFetch } from "./http.js";

function jsonFetch(status: number, body: unknown): AiFetch {
  return async () =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("OpenAI test connection uses /models and never sends the prompt", async () => {
  let url = "";
  const fetchImpl: AiFetch = async (input) => {
    url = String(input);
    return new Response(JSON.stringify({ data: [{ id: "gpt-4o" }, { id: "gpt-4o-mini" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  await testOpenAiKey("sk-abcdefghijklmnopqrstuvwxyz", "gpt-4o", fetchImpl);
  assert.match(url, /\/models$/);
});

test("a missing model is a model_unavailable error", async () => {
  await assert.rejects(
    () => testOpenAiKey("sk-abcdefghijklmnopqrstuvwxyz", "nope-model", jsonFetch(200, { data: [{ id: "gpt-4o" }] })),
    (error: Error & { code?: string }) => error.code === "model_unavailable",
  );
});

test("chat completions map to draft JSON", async () => {
  const fetchImpl = jsonFetch(200, {
    choices: [{ message: { content: '{"kind":"thanks","body":"Got it","signOff":"Dean"}' } }],
  });
  const raw = await completeOpenAi({
    key: "sk-abcdefghijklmnopqrstuvwxyz",
    model: "gpt-4o",
    prompt: "synthetic thread",
    mode: "draft",
    fetchImpl,
  });
  assert.deepEqual(parseDraftJson(raw), { kind: "thanks", body: "Got it", signOff: "Dean" });
});

test("401 becomes an invalid key", async () => {
  await assert.rejects(
    () =>
      completeOpenAi({
        key: "sk-abcdefghijklmnopqrstuvwxyz",
        model: "gpt-4o",
        prompt: "x",
        mode: "draft",
        fetchImpl: jsonFetch(401, { error: { code: "invalid_api_key" } }),
      }),
    (error: Error & { code?: string }) => error.code === "invalid_key",
  );
});
