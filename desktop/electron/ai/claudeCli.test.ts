import assert from "node:assert/strict";
import test from "node:test";
import { extractClaudeSignInUrl } from "./claudeCli.js";

test("Claude sign-in URLs are taken from CLI output and others ignored", () => {
  assert.equal(
    extractClaudeSignInUrl("Open https://claude.ai/oauth/authorize?code=1 to continue"),
    "https://claude.ai/oauth/authorize?code=1",
  );
  assert.equal(extractClaudeSignInUrl("https://evil.example/login"), undefined);
  assert.equal(extractClaudeSignInUrl(""), undefined);
});
