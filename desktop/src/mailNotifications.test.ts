import assert from "node:assert/strict";
import test from "node:test";
import { shouldShowLocalMailBanner } from "./mailNotificationPolicy.ts";

test("a focused window and Apple push both skip the in-app banner", () => {
  assert.equal(shouldShowLocalMailBanner({ focused: true, remote: true }), false);
  assert.equal(shouldShowLocalMailBanner({ focused: true, remote: false }), false);
  assert.equal(shouldShowLocalMailBanner({ focused: false, remote: true }), false);
  assert.equal(shouldShowLocalMailBanner({ focused: false, remote: false }), true);
  assert.equal(shouldShowLocalMailBanner(null, true), false);
  assert.equal(shouldShowLocalMailBanner(null, false), true);
});
