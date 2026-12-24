/** How long a focused Mac may go without a last-seen refresh before banners treat it as crashed. */
export const APNS_STALE_AFTER_MS = 30 * 60 * 1000;
/** Refresh last-seen before the relay stale window, without the old 45-second poll. */
export const APNS_REFRESH_AFTER_MS = 20 * 60 * 1000;
/** Local Apple token read. This does not call Supabase unless the fingerprint changed or last-seen is stale. */
export const APNS_LOCAL_CHECK_MS = 5 * 60 * 1000;

export const MAC_APNS_BUNDLE_ID = "app.z8l.desktop";

export type ApnsRegisterFingerprint = {
  token: string;
  email: string;
  bundleId: string;
  quiet: boolean;
  skipLabels: string;
  refreshToken: string;
};

export function apnsSkipLabelsKey(labels: readonly string[]): string {
  return [...new Set(labels.map((label) => label.trim()).filter(Boolean))].sort().join(",");
}

export function apnsFingerprintKey(fp: ApnsRegisterFingerprint): string {
  return [fp.token, fp.email.trim().toLowerCase(), fp.bundleId, fp.quiet ? "1" : "0", fp.skipLabels, fp.refreshToken].join("\n");
}

/** True when the Mac must POST apns-register. Unchanged token, account, and push state stay local. */
export function shouldRegisterApns(opts: {
  next: ApnsRegisterFingerprint;
  lastSuccess: ApnsRegisterFingerprint | null;
  lastSuccessAt: number | null;
  now: number;
  refreshAfterMs?: number;
}): boolean {
  if (!opts.next.token) return false;
  if (!opts.lastSuccess || opts.lastSuccessAt == null) return true;
  if (apnsFingerprintKey(opts.next) !== apnsFingerprintKey(opts.lastSuccess)) return true;
  const refreshAfter = opts.refreshAfterMs ?? APNS_REFRESH_AFTER_MS;
  return opts.now - opts.lastSuccessAt >= refreshAfter;
}
