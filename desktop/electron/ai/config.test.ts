import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeAiConfig } from "./types.js";

test("config sanitize drops unknown kinds and never keeps a key field", () => {
  const next = sanitizeAiConfig({
    kind: "openai",
    model: "gpt-4o",
    autocompleteModel: "",
    apiKey: "sk-abcdefghijklmnopqrstuvwxyz",
    key: "nope",
  });
  assert.equal(next.kind, "openai");
  assert.equal(next.model, "gpt-4o");
  assert.equal(next.autocompleteModel, "gpt-4o-mini");
  assert.equal("apiKey" in next, false);
  assert.equal("key" in next, false);
  assert.deepEqual(sanitizeAiConfig({ kind: "mystery" }).kind, "none");
});
