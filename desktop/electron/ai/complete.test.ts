import assert from "node:assert/strict";
import test from "node:test";
import { completeDraft, completeSuggest, testPastedKey } from "./complete.js";
import type { AiFetch } from "./http.js";
import type { AiProviderConfig } from "./types.js";

const config: AiProviderConfig = {
  kind: "openai",
  model: "gpt-4o",
  autocompleteModel: "gpt-4o-mini",
  baseUrl: "",
};

test("suggest uses the fast model", async () => {
  let model = "";
  const fetchImpl: AiFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    model = body.model ?? "";
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"kind":"thanks","body":"ok","signOff":""}' } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  await completeSuggest("synthetic prompt", {
    fetchImpl,
    config,
    keys: { openai: "sk-abcdefghijklmnopqrstuvwxyz" },
  });
  assert.equal(model, "gpt-4o-mini");
});

test("draft uses the default model", async () => {
  let model = "";
  const fetchImpl: AiFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    model = body.model ?? "";
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"kind":"followup","body":"Hello","signOff":"D"}' } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const result = await completeDraft("synthetic prompt", {
    fetchImpl,
    config,
    keys: { openai: "sk-abcdefghijklmnopqrstuvwxyz" },
  });
  assert.equal(model, "gpt-4o");
  assert.equal(result.body, "Hello");
});

test("a pasted invalid key fails before any complete call", async () => {
  const fetchImpl: AiFetch = async () =>
    new Response(JSON.stringify({ error: { code: "invalid_api_key" } }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  const result = await testPastedKey({
    kind: "openai",
    key: "sk-abcdefghijklmnopqrstuvwxyz",
    model: "gpt-4o",
    fetchImpl,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "invalid_key");
});
