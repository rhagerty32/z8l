import assert from "node:assert/strict";
import test from "node:test";
import { permissionFromShowResult, shouldShowLocalMailBanner } from "./mailNotificationPolicy.ts";

test("a successful native banner is granted; blocked is denied", () => {
  assert.equal(permissionFromShowResult({ ok: true }), "granted");
  assert.equal(permissionFromShowResult({ ok: false, reason: "denied" }), "denied");
  assert.equal(permissionFromShowResult({ ok: false, reason: "unsupported" }), "denied");
  assert.equal(permissionFromShowResult({ ok: false, reason: "failed" }), "default");
});

test("a focused window and Apple push both skip the in-app banner", () => {
  assert.equal(shouldShowLocalMailBanner({ focused: true, remote: true }), false);
  assert.equal(shouldShowLocalMailBanner({ focused: true, remote: false }), false);
  assert.equal(shouldShowLocalMailBanner({ focused: false, remote: true }), false);
  assert.equal(shouldShowLocalMailBanner({ focused: false, remote: false }), true);
  assert.equal(shouldShowLocalMailBanner(null, true), false);
  assert.equal(shouldShowLocalMailBanner(null, false), true);
});
