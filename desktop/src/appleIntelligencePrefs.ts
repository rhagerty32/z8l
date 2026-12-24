/**
 * On-device AI feature switches. Settings › Compose ›
 * On-device AI. The master switch turns every on-device model
 * feature off; each feature can also be turned off on its own.
 */

export type DictationEnginePref = "enhanced" | "apple";

export type AppleIntelligencePrefs = {
  /** Master switch. Off means no on-device model calls at all. */
  enabled: boolean;
  /** On-device AI prompts: composer button, slash item, command palette. */
  draftedReplies: boolean;
  /** Auto-fill / inline ghost text in an empty composer. Tab accepts it. */
  replySuggestions: boolean;
  /** Thread summaries: the peek strip above the composer. */
  summaries: boolean;
  /** Composer dictation. Speech stays on this Mac. */
  dictation: boolean;
  /** Dictation engine: enhanced Parakeet model, or Apple Speech native. */
  dictationEngine: DictationEnginePref;
};

export const DEFAULT_APPLE_INTELLIGENCE_PREFS: AppleIntelligencePrefs = {
  enabled: true,
  draftedReplies: true,
  replySuggestions: true,
  summaries: true,
  dictation: true,
  dictationEngine: "enhanced",
};

export function sanitizeAppleIntelligencePrefs(value: unknown): AppleIntelligencePrefs {
  if (!value || typeof value !== "object") return { ...DEFAULT_APPLE_INTELLIGENCE_PREFS };
  const raw = value as Partial<Record<keyof AppleIntelligencePrefs, unknown>>;
  const bool = (input: unknown, fallback: boolean) =>
    typeof input === "boolean" ? input : fallback;
  const draftedReplies = bool(raw.draftedReplies, DEFAULT_APPLE_INTELLIGENCE_PREFS.draftedReplies);
  return {
    enabled: bool(raw.enabled, DEFAULT_APPLE_INTELLIGENCE_PREFS.enabled),
    draftedReplies,
    // Reply suggestions used to ship inside drafted replies. An existing
    // opt-out of drafted replies stays an opt-out of auto-fill until the
    // user sets this switch themselves.
    replySuggestions: bool(
      raw.replySuggestions,
      typeof raw.draftedReplies === "boolean" ? draftedReplies : DEFAULT_APPLE_INTELLIGENCE_PREFS.replySuggestions,
    ),
    summaries: bool(raw.summaries, DEFAULT_APPLE_INTELLIGENCE_PREFS.summaries),
    dictation: bool(raw.dictation, DEFAULT_APPLE_INTELLIGENCE_PREFS.dictation),
    dictationEngine: raw.dictationEngine === "apple" ? "apple" : "enhanced",
  };
}

export type AppleIntelligenceFeature = "draftedReplies" | "replySuggestions" | "summaries" | "dictation";

/** A feature runs only when the master switch and its own switch are on. */
export function appleIntelligenceFeatureEnabled(
  prefs: AppleIntelligencePrefs,
  feature: AppleIntelligenceFeature,
): boolean {
  return prefs.enabled && prefs[feature];
}

/**
 * On-device AI stays off on no-reply threads: there is nothing to draft
 * or auto-fill, and the summary peek would sit above a dead composer.
 */
export function appleIntelligenceOnThread(
  prefs: AppleIntelligencePrefs,
  feature: AppleIntelligenceFeature,
  input: { noReply: boolean },
): boolean {
  return !input.noReply && appleIntelligenceFeatureEnabled(prefs, feature);
}
