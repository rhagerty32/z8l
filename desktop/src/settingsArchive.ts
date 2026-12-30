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

export function collectLocalSettings(storage: SettingsStorage): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key || SKIP_UI_KEYS.has(key) || !SETTING_KEY.test(key)) continue;
    const value = storage.getItem(key);
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

export function applyLocalSettings(settings: Record<string, string>, storage: SettingsStorage): void {
  const current = collectLocalSettings(storage);
  for (const key of Object.keys(current)) storage.removeItem(key);
  for (const [key, value] of Object.entries(settings)) {
    if (!SETTING_KEY.test(key) || SKIP_UI_KEYS.has(key) || typeof value !== "string") continue;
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
