/**
 * Versioned telemetry consent. The disclosure modal shows once per version:
 * to new users after first sign-in, and to existing installs that update
 * without ever having been asked (no stored version = not yet asked, never
 * opted in). Bump only when what is collected changes materially; declining
 * is respected until then. The consent switch defaults OFF and sets both
 * crash reports and usage statistics together. Settings can split them later.
 */
export const TELEMETRY_CONSENT_VERSION = 1;

export const PRIVACY_POLICY_URL = "https://z8l.email/privacy";

export function shouldShowTelemetryConsent(input: {
  signedIn: boolean;
  /** Stored consent version; 0/absent means never asked. */
  consentVersion: number;
  currentVersion?: number;
}): boolean {
  if (!input.signedIn) return false;
  const current = input.currentVersion ?? TELEMETRY_CONSENT_VERSION;
  return !(input.consentVersion >= current);
}
