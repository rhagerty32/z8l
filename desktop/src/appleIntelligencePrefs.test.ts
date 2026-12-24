import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_APPLE_INTELLIGENCE_PREFS,
  appleIntelligenceFeatureEnabled,
  appleIntelligenceOnThread,
  sanitizeAppleIntelligencePrefs,
} from "./appleIntelligencePrefs.ts";
import { replyTargetsAreNoReply } from "./replyRecipients.ts";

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
    replySuggestions: true,
    summaries: true,
    dictation: true,
    dictationEngine: "enhanced",
  });
  assert.deepEqual(
    sanitizeAppleIntelligencePrefs({ enabled: true, draftedReplies: false, summaries: false, dictation: false }),
    { enabled: true, draftedReplies: false, replySuggestions: false, summaries: false, dictation: false, dictationEngine: "enhanced" },
  );
  assert.deepEqual(
    sanitizeAppleIntelligencePrefs({
      enabled: true,
      draftedReplies: false,
      replySuggestions: true,
      summaries: true,
    }),
    { enabled: true, draftedReplies: false, replySuggestions: true, summaries: true, dictation: true, dictationEngine: "enhanced" },
  );
});

test("an older drafted-replies opt-out also turns auto-fill off until the user sets it", () => {
  assert.equal(sanitizeAppleIntelligencePrefs({ draftedReplies: false }).replySuggestions, false);
  assert.equal(sanitizeAppleIntelligencePrefs({ draftedReplies: true }).replySuggestions, true);
  assert.equal(sanitizeAppleIntelligencePrefs({ enabled: true }).replySuggestions, true);
});

test("feature runs only when master and feature switches are on", () => {
  const on = { enabled: true, draftedReplies: true, replySuggestions: true, summaries: true, dictation: true, dictationEngine: "enhanced" };
  assert.equal(appleIntelligenceFeatureEnabled(on, "draftedReplies"), true);
  assert.equal(appleIntelligenceFeatureEnabled(on, "replySuggestions"), true);
  assert.equal(appleIntelligenceFeatureEnabled(on, "summaries"), true);
  assert.equal(appleIntelligenceFeatureEnabled(on, "dictation"), true);

  const masterOff = { ...on, enabled: false };
  assert.equal(appleIntelligenceFeatureEnabled(masterOff, "draftedReplies"), false);
  assert.equal(appleIntelligenceFeatureEnabled(masterOff, "replySuggestions"), false);
  assert.equal(appleIntelligenceFeatureEnabled(masterOff, "summaries"), false);
  assert.equal(appleIntelligenceFeatureEnabled(masterOff, "dictation"), false);

  const draftsOff = { ...on, draftedReplies: false };
  assert.equal(appleIntelligenceFeatureEnabled(draftsOff, "draftedReplies"), false);
  assert.equal(appleIntelligenceFeatureEnabled(draftsOff, "replySuggestions"), true);
  assert.equal(appleIntelligenceFeatureEnabled(draftsOff, "summaries"), true);

  const suggestionsOff = { ...on, replySuggestions: false };
  assert.equal(appleIntelligenceFeatureEnabled(suggestionsOff, "draftedReplies"), true);
  assert.equal(appleIntelligenceFeatureEnabled(suggestionsOff, "replySuggestions"), false);
  assert.equal(appleIntelligenceFeatureEnabled(suggestionsOff, "summaries"), true);

  const summariesOff = { ...on, summaries: false };
  assert.equal(appleIntelligenceFeatureEnabled(summariesOff, "draftedReplies"), true);
  assert.equal(appleIntelligenceFeatureEnabled(summariesOff, "replySuggestions"), true);
  assert.equal(appleIntelligenceFeatureEnabled(summariesOff, "summaries"), false);

  const dictationOff = { ...on, dictation: false };
  assert.equal(appleIntelligenceFeatureEnabled(dictationOff, "dictation"), false);
  assert.equal(appleIntelligenceFeatureEnabled(dictationOff, "summaries"), true);
});

test("no-reply threads suppress every on-device feature regardless of settings", () => {
  const on = { enabled: true, draftedReplies: true, replySuggestions: true, summaries: true, dictation: true, dictationEngine: "enhanced" };
  assert.equal(appleIntelligenceOnThread(on, "draftedReplies", { noReply: false }), true);
  assert.equal(appleIntelligenceOnThread(on, "replySuggestions", { noReply: false }), true);
  assert.equal(appleIntelligenceOnThread(on, "summaries", { noReply: false }), true);

  assert.equal(appleIntelligenceOnThread(on, "draftedReplies", { noReply: true }), false);
  assert.equal(appleIntelligenceOnThread(on, "replySuggestions", { noReply: true }), false);
  assert.equal(appleIntelligenceOnThread(on, "summaries", { noReply: true }), false);

  const draftsOff = { ...on, draftedReplies: false };
  assert.equal(appleIntelligenceOnThread(draftsOff, "draftedReplies", { noReply: false }), false);
  assert.equal(appleIntelligenceOnThread(draftsOff, "summaries", { noReply: false }), true);

  const summariesOff = { ...on, summaries: false };
  assert.equal(appleIntelligenceOnThread(summariesOff, "summaries", { noReply: false }), false);
  assert.equal(appleIntelligenceOnThread(summariesOff, "draftedReplies", { noReply: false }), true);

  assert.equal(appleIntelligenceOnThread({ ...on, enabled: false }, "summaries", { noReply: false }), false);
});

test("a Figma no-reply thread keeps summaries, drafts, and auto-fill off", () => {
  const noReply = replyTargetsAreNoReply({ to: ["no-reply@figma.com"], cc: [] });
  assert.equal(noReply, true);
  const on = DEFAULT_APPLE_INTELLIGENCE_PREFS;
  assert.equal(appleIntelligenceOnThread(on, "summaries", { noReply }), false);
  assert.equal(appleIntelligenceOnThread(on, "draftedReplies", { noReply }), false);
  assert.equal(appleIntelligenceOnThread(on, "replySuggestions", { noReply }), false);
});

test("dictation engine pref sanitizes to enhanced unless apple", () => {
  assert.equal(sanitizeAppleIntelligencePrefs({ dictationEngine: "apple" }).dictationEngine, "apple");
  assert.equal(sanitizeAppleIntelligencePrefs({ dictationEngine: "off" }).dictationEngine, "enhanced");
});
