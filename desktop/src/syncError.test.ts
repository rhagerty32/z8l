import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { authErrorAfterCancel, authErrorCopy, syncErrorKind } from "./syncError.ts";

test("expired Google sign-in gets the sign-in-again card", () => {
  assert.equal(syncErrorKind("invalid_grant: Token has been expired or revoked"), "expired");
  assert.equal(syncErrorKind("Sign in again to keep syncing"), "expired");
});

test("network trouble gets the can't-reach-Gmail card", () => {
  assert.equal(syncErrorKind("fetch failed"), "offline");
  assert.equal(syncErrorKind("getaddrinfo ENOTFOUND gmail.googleapis.com"), "offline");
  assert.equal(syncErrorKind("Couldn’t load your mail. Check your connection and try again."), "offline");
});

test("anything else keeps the plain try-again card", () => {
  assert.equal(syncErrorKind("Gmail API error (400): Bad Request"), "other");
});

test("invalid_grant JSON becomes human reconnect copy, no raw payload", () => {
  const copy = authErrorCopy(
    'Google token exchange failed: {"error": "invalid_grant", "error_description": "Token has been expired or revoked."}',
  );
  assert.equal(copy.title, "Google sign-in expired");
  assert.equal(copy.action, "reconnect");
  assert.equal(copy.actionLabel, "Reconnect Google");
  assert.equal(copy.code, "invalid_grant");
  assert.doesNotMatch(copy.detail, /[{}]|invalid_grant/);
});

test("offline and unknown payloads stay plain-language", () => {
  assert.equal(authErrorCopy("fetch failed").action, "retry");
  const other = authErrorCopy('{"error":{"code":500,"message":"backend exploded"}}');
  assert.doesNotMatch(other.detail, /[{}]|backend/);
  assert.equal(authErrorCopy("UI preview mode — Google sign-in is disabled.").detail,
    "UI preview mode — Google sign-in is disabled.");
});

test("sign-in timeout is not offline, and offers another try", () => {
  const copy = authErrorCopy("Sign-in timed out. Finish Google’s prompt in your browser, then return to z8l.");
  assert.equal(copy.title, "Google sign-in timed out");
  assert.equal(copy.action, "reconnect");
});

test("canceling a reconnect restores the error card; first sign-in stays clean", () => {
  assert.equal(authErrorAfterCancel("invalid_grant", true), "invalid_grant");
  assert.equal(authErrorAfterCancel("invalid_grant", false), null);
  assert.equal(authErrorAfterCancel(null, true), null);
});

test("successful re-auth clears the error immediately; old-token failures cannot resurrect it", () => {
  const worker = readFileSync(new URL("../electron/syncWorker.ts", import.meta.url), "utf8");
  // Success path clears before the first-sync push, not at sync completion.
  assert.match(worker, /this\.authError = null;\s+this\.authErrorBeforeSignIn = null;/);
  // Background auth failures during the browser prompt are swallowed.
  assert.match(worker, /if \(this\.signingIn\) return true;/);
  assert.match(worker, /!\(this\.signingIn && authFailure\)/);
});
