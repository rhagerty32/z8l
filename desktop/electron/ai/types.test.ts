import assert from "node:assert/strict";
import test from "node:test";
import { connectedLabel, last4, withDefaults } from "./types.js";

test("last4 never returns a short secret", () => {
  assert.equal(last4(""), "");
  assert.equal(last4("sk"), "");
  assert.equal(last4("sk-abcdefghijklmnopqrstuvwxyz"), "wxyz");
});

test("withDefaults picks a fast autocomplete model", () => {
  const openai = withDefaults("openai");
  assert.equal(openai.model, "gpt-4o");
  assert.equal(openai.autocompleteModel, "gpt-4o-mini");
  const anthropic = withDefaults("anthropic");
  assert.equal(anthropic.autocompleteModel, "claude-haiku-4-5");
});

test("connected labels stay short and user-facing", () => {
  assert.equal(connectedLabel({ kind: "chatgpt" }), "Connected: ChatGPT plan");
  assert.equal(connectedLabel({ kind: "codex", plan: "Plus" }), "Connected: Plus plan via Codex");
  assert.equal(connectedLabel({ kind: "codex" }), "Connected: ChatGPT plan via Codex");
  assert.equal(connectedLabel({ kind: "openai", keyLast4: "9f3a" }), "Connected: OpenAI key ···9f3a");
  assert.equal(connectedLabel({ kind: "none" }), "Not connected");
});
