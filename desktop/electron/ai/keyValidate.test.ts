import assert from "node:assert/strict";
import test from "node:test";
import { validateBaseUrl, validatePastedKey } from "./keyValidate.js";

test("paste validation is friendly and rejects junk", () => {
  assert.equal(validatePastedKey("openai", "").ok, false);
  assert.equal(validatePastedKey("openai", "sk-not a key").ok, false);
  assert.equal(validatePastedKey("openai", "sk-abcdefghijklmnopqrstuvwxyz").ok, true);
  assert.equal(validatePastedKey("anthropic", "sk-abcdefghijklmnopqrstuvwxyz").ok, false);
  assert.equal(validatePastedKey("anthropic", "sk-ant-abcdefghijklmnopqrstuvwxyz").ok, true);
  assert.equal(validatePastedKey("gemini", "short").ok, false);
  assert.equal(validatePastedKey("gemini", "AIzaSyDummyKeyValue123456").ok, true);
});

test("compat base URLs must be http(s)", () => {
  assert.equal(validateBaseUrl("").ok, false);
  assert.equal(validateBaseUrl("not-a-url").ok, false);
  assert.equal(validateBaseUrl("https://api.openai.com/v1").ok, true);
});
