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

test("ChatGPT plan suggest uses the fast model on the Responses API", async () => {
  let model = "";
  let path = "";
  const fetchImpl: AiFetch = async (url, init) => {
    path = String(url);
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string; store?: boolean; stream?: boolean };
    model = body.model ?? "";
    assert.equal(body.store, false);
    assert.equal(body.stream, true);
    const sse = [
      'data: {"type":"response.output_text.delta","delta":"{\\"kind\\":\\"thanks\\",\\"body\\":\\"ok\\",\\"signOff\\":\\"\\"}"}',
      "",
      'data: {"type":"response.completed","response":{}}',
      "",
    ].join("\n");
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const result = await completeSuggest("synthetic prompt", {
    fetchImpl,
    config: { kind: "chatgpt", model: "gpt-5.2", autocompleteModel: "gpt-5.2-mini", baseUrl: "" },
    accessToken: "access_test",
  });
  assert.equal(model, "gpt-5.2-mini");
  assert.match(path, /\/responses$/);
  assert.equal(result.body, "ok");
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
