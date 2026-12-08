import assert from "node:assert/strict";
import test from "node:test";
import { syncErrorKind } from "./syncError.ts";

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
