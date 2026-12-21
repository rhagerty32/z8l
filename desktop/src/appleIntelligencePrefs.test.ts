import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_APPLE_INTELLIGENCE_PREFS,
  appleIntelligenceFeatureEnabled,
  sanitizeAppleIntelligencePrefs,
} from "./appleIntelligencePrefs.ts";

test("sanitize defaults everything on for missing or malformed values", () => {
  assert.deepEqual(sanitizeAppleIntelligencePrefs(undefined), DEFAULT_APPLE_INTELLIGENCE_PREFS);
  assert.deepEqual(sanitizeAppleIntelligencePrefs(null), DEFAULT_APPLE_INTELLIGENCE_PREFS);
  assert.deepEqual(sanitizeAppleIntelligencePrefs("off"), DEFAULT_APPLE_INTELLIGENCE_PREFS);
  assert.deepEqual(sanitizeAppleIntelligencePrefs({ enabled: "no" }), DEFAULT_APPLE_INTELLIGENCE_PREFS);
});

test("sanitize keeps stored switches and defaults the rest", () => {
  assert.deepEqual(sanitizeAppleIntelligencePrefs({ enabled: false }), {
    enabled: false,
    draftedReplies: true,
    summaries: true,
  });
  assert.deepEqual(
    sanitizeAppleIntelligencePrefs({ enabled: true, draftedReplies: false, summaries: false }),
    { enabled: true, draftedReplies: false, summaries: false },
  );
});

test("feature runs only when master and feature switches are on", () => {
  const on = { enabled: true, draftedReplies: true, summaries: true };
  assert.equal(appleIntelligenceFeatureEnabled(on, "draftedReplies"), true);
  assert.equal(appleIntelligenceFeatureEnabled(on, "summaries"), true);

  const masterOff = { ...on, enabled: false };
  assert.equal(appleIntelligenceFeatureEnabled(masterOff, "draftedReplies"), false);
  assert.equal(appleIntelligenceFeatureEnabled(masterOff, "summaries"), false);

  const draftsOff = { ...on, draftedReplies: false };
  assert.equal(appleIntelligenceFeatureEnabled(draftsOff, "draftedReplies"), false);
  assert.equal(appleIntelligenceFeatureEnabled(draftsOff, "summaries"), true);

  const summariesOff = { ...on, summaries: false };
  assert.equal(appleIntelligenceFeatureEnabled(summariesOff, "draftedReplies"), true);
  assert.equal(appleIntelligenceFeatureEnabled(summariesOff, "summaries"), false);
});
