/** Renderer helpers for collecting and applying a settings transfer. */

const SKIP_UI_KEYS = new Set([
  "z8l.mailSearchRecent",
  "z8l.commandPaletteRecent",
  "z8l.gmailDraftLinks.v1",
  "z8l.gmailLabels",
  "z8l.conversationLabels",
  "z8l.otpAutoArchiveHandled",
]);

const KEEP_ON_RESET = new Set([
  "z8l-contact-overrides",
  "z8l-contact-notes",
  "z8l.telemetryConsentVersion",
]);

const SETTING_KEY = /^z8l[.-]/;

export type SettingsStorage = {
  length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function isSkippedKey(key: string): boolean {
  if (SKIP_UI_KEYS.has(key)) return true;
  // Account-scoped variants (key:<email>) of device-local label caches.
  const colon = key.lastIndexOf(":");
  return colon > 0 && SKIP_UI_KEYS.has(key.slice(0, colon));
}

export function collectLocalSettings(storage: SettingsStorage): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key || isSkippedKey(key) || !SETTING_KEY.test(key)) continue;
    const value = storage.getItem(key);
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

export function applyLocalSettings(settings: Record<string, string>, storage: SettingsStorage): void {
  const current = collectLocalSettings(storage);
  for (const key of Object.keys(current)) storage.removeItem(key);
  for (const [key, value] of Object.entries(settings)) {
    if (!SETTING_KEY.test(key) || isSkippedKey(key) || typeof value !== "string") continue;
    storage.setItem(key, value);
  }
}

/** Drop preference keys so launch falls back to defaults. Sign-in, contacts, and consent stay. */
export function clearLocalSettings(storage: SettingsStorage): void {
  const current = collectLocalSettings(storage);
  for (const key of Object.keys(current)) {
    if (KEEP_ON_RESET.has(key)) continue;
    storage.removeItem(key);
  }
}
