import assert from "node:assert/strict";
import test from "node:test";
import { redactAiText, redactUnknown } from "./redact.js";

test("API keys never survive redaction", () => {
  const openai = "failed sk-abcdefghijklmnopqrstuvwxyz";
  const anthropic = "bad sk-ant-abcdefghijklmnopqrstuvwxyz";
  const gemini = "AIzaSyDummyKeyValue1234567890";
  assert.equal(redactAiText(openai).includes("sk-abcdefghijklmnopqrstuvwxyz"), false);
  assert.match(redactAiText(openai), /sk-\[redacted\]/);
  assert.match(redactAiText(anthropic), /sk-ant-\[redacted\]/);
  assert.match(redactAiText(gemini), /AIza\[redacted\]/);
  assert.match(redactAiText("OPENAI_API_KEY=sk-secretvalue123456"), /OPENAI_API_KEY=\[redacted\]/);
  assert.match(redactAiText('Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz'), /Bearer \[redacted\]/);
  assert.match(redactAiText('{"access_token":"tok","refresh_token":"r"}'), /\[redacted\]/);
  assert.match(
    redactAiText("eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signaturepartthatislongenough"),
    /\[redacted-jwt\]/,
  );
});

test("object keys named secret are stripped", () => {
  const out = redactUnknown({ apiKey: "sk-abcdefghijklmnopqrstuvwxyz", nested: { token: "abc" } }) as Record<string, unknown>;
  assert.equal(out.apiKey, "[redacted]");
  assert.equal((out.nested as Record<string, unknown>).token, "[redacted]");
});
