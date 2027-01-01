import assert from "node:assert/strict";
import test from "node:test";
import { completeGemini } from "./gemini.js";
import type { AiFetch } from "./http.js";

test("Gemini completions read candidate text and keep the key off the URL", async () => {
  let url = "";
  let header = "";
  const fetchImpl: AiFetch = async (input, init) => {
    url = String(input);
    header = String((init?.headers as Record<string, string>)["x-goog-api-key"] ?? "");
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"summary":"Short recap"}' }] } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const raw = await completeGemini({
    key: "AIzaSyDummyKeyValue1234567890",
    model: "gemini-2.0-flash",
    prompt: "synthetic thread",
    mode: "summary",
    fetchImpl,
  });
  assert.match(raw, /Short recap/);
  assert.equal(url.includes("AIza"), false);
  assert.equal(url.includes("key="), false);
  assert.equal(header, "AIzaSyDummyKeyValue1234567890");
});
