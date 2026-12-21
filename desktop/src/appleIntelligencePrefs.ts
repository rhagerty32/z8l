/**
 * Apple Intelligence feature switches. Settings › General ›
 * Apple Intelligence. The master switch turns every on-device model
 * feature off; each feature can also be turned off on its own.
 */

export type AppleIntelligencePrefs = {
  /** Master switch. Off means no model calls at all. */
  enabled: boolean;
  /** Drafted replies: composer button, slash item, palette, suggestions. */
  draftedReplies: boolean;
  /** Thread summaries: the peek strip above the composer. */
  summaries: boolean;
};

export const DEFAULT_APPLE_INTELLIGENCE_PREFS: AppleIntelligencePrefs = {
  enabled: true,
  draftedReplies: true,
  summaries: true,
};

export function sanitizeAppleIntelligencePrefs(value: unknown): AppleIntelligencePrefs {
  if (!value || typeof value !== "object") return { ...DEFAULT_APPLE_INTELLIGENCE_PREFS };
  const raw = value as Partial<Record<keyof AppleIntelligencePrefs, unknown>>;
  const bool = (input: unknown, fallback: boolean) =>
    typeof input === "boolean" ? input : fallback;
  return {
    enabled: bool(raw.enabled, DEFAULT_APPLE_INTELLIGENCE_PREFS.enabled),
    draftedReplies: bool(raw.draftedReplies, DEFAULT_APPLE_INTELLIGENCE_PREFS.draftedReplies),
    summaries: bool(raw.summaries, DEFAULT_APPLE_INTELLIGENCE_PREFS.summaries),
  };
}

export type AppleIntelligenceFeature = "draftedReplies" | "summaries";

/** A feature runs only when the master switch and its own switch are on. */
export function appleIntelligenceFeatureEnabled(
  prefs: AppleIntelligencePrefs,
  feature: AppleIntelligenceFeature,
): boolean {
  return prefs.enabled && prefs[feature];
}
