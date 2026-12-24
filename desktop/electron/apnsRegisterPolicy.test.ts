import assert from "node:assert/strict";
import test from "node:test";
import {
  APNS_REFRESH_AFTER_MS,
  apnsSkipLabelsKey,
  shouldRegisterApns,
  type ApnsRegisterFingerprint,
} from "./apnsRegisterPolicy.js";

const BASE: ApnsRegisterFingerprint = {
  token: "ab".repeat(32),
  email: "Ryan@Example.com",
  bundleId: "app.z8l.desktop",
  quiet: false,
  skipLabels: "CATEGORY_UPDATES",
  refreshToken: "refresh",
};

test("apns-register skips a repeat call when the token and account did not change", () => {
  assert.equal(
    shouldRegisterApns({
      next: { ...BASE, email: "ryan@example.com" },
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: 1_000 + 45_000,
    }),
    false,
  );
});

test("apns-register fires when the token, account, quiet state, or skip list changes", () => {
  const later = 1_000 + 45_000;
  assert.equal(shouldRegisterApns({ next: BASE, lastSuccess: null, lastSuccessAt: null, now: later }), true);
  assert.equal(
    shouldRegisterApns({
      next: { ...BASE, token: "cd".repeat(32) },
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: later,
    }),
    true,
  );
  assert.equal(
    shouldRegisterApns({
      next: { ...BASE, email: "other@example.com" },
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: later,
    }),
    true,
  );
  assert.equal(
    shouldRegisterApns({
      next: { ...BASE, quiet: true },
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: later,
    }),
    true,
  );
  assert.equal(
    shouldRegisterApns({
      next: { ...BASE, skipLabels: apnsSkipLabelsKey(["CATEGORY_SOCIAL", "CATEGORY_UPDATES"]) },
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: later,
    }),
    true,
  );
});

test("apns-register refreshes last-seen only after the stale window, not on every poll", () => {
  assert.equal(
    shouldRegisterApns({
      next: BASE,
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: 1_000 + APNS_REFRESH_AFTER_MS - 1,
    }),
    false,
  );
  assert.equal(
    shouldRegisterApns({
      next: BASE,
      lastSuccess: BASE,
      lastSuccessAt: 1_000,
      now: 1_000 + APNS_REFRESH_AFTER_MS,
    }),
    true,
  );
});
