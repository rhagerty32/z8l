/** localStorage values mirrored into prefs.json so an update can put them back. */

const KEY = /^z8l[.-][A-Za-z0-9._-]{0,80}$/;
const MAX_VALUE = 200_000;
const MAX_KEYS = 120;

export function sanitizeUiSettings(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (Object.keys(out).length >= MAX_KEYS) break;
    if (!KEY.test(key) || typeof raw !== "string" || raw.length > MAX_VALUE) continue;
    out[key] = raw;
  }
  return out;
}
