import assert from "node:assert/strict";
import test from "node:test";
import { allowedAiUrl, mapProviderHttpError } from "./http.js";

test("HTTP errors become plain-language codes", () => {
  assert.equal(mapProviderHttpError(401, '{"error":{"code":"invalid_api_key"}}').code, "invalid_key");
  assert.equal(mapProviderHttpError(429, "rate limit").code, "rate_limited");
  assert.equal(mapProviderHttpError(402, "insufficient_quota").code, "no_billing");
  assert.equal(mapProviderHttpError(404, "model_not_found").code, "model_unavailable");
  assert.equal(mapProviderHttpError(500, "oops").code, "network");
});

test("error bodies never keep the raw key", () => {
  const error = mapProviderHttpError(401, "invalid sk-abcdefghijklmnopqrstuvwxyz");
  assert.equal(error.message.includes("sk-abcdefghijklmnopqrstuvwxyz"), false);
});

test("only provider sign-in and key pages can open", () => {
  assert.equal(allowedAiUrl("https://chatgpt.com/#settings/Usage"), true);
  assert.equal(allowedAiUrl("https://platform.openai.com/api-keys"), true);
  assert.equal(allowedAiUrl("https://console.anthropic.com/settings/keys"), true);
  assert.equal(allowedAiUrl("https://aistudio.google.com/apikey"), true);
  assert.equal(allowedAiUrl("https://evil.example/openai.com"), false);
  assert.equal(allowedAiUrl("http://platform.openai.com/api-keys"), false);
});
