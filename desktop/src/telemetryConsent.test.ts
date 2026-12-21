import assert from "node:assert/strict";
import test from "node:test";
import { shouldShowTelemetryConsent, TELEMETRY_CONSENT_VERSION } from "./telemetryConsent.ts";

test("consent modal gating: new, existing-no-flag, accepted, older version", () => {
  // New user, just signed in, never asked.
  assert.equal(shouldShowTelemetryConsent({ signedIn: true, consentVersion: 0 }), true);
  // Existing install updating with no flag stored: asked once, not opted in.
  assert.equal(shouldShowTelemetryConsent({ signedIn: true, consentVersion: 0 }), true);
  // Already answered the current version (accept or decline): never nagged.
  assert.equal(
    shouldShowTelemetryConsent({ signedIn: true, consentVersion: TELEMETRY_CONSENT_VERSION }),
    false,
  );
  // Answered an older version; a material bump re-asks once.
  assert.equal(
    shouldShowTelemetryConsent({ signedIn: true, consentVersion: 1, currentVersion: 2 }),
    true,
  );
  assert.equal(
    shouldShowTelemetryConsent({ signedIn: true, consentVersion: 2, currentVersion: 2 }),
    false,
  );
  // Signed out: wait until after sign-in.
  assert.equal(shouldShowTelemetryConsent({ signedIn: false, consentVersion: 0 }), false);
});
