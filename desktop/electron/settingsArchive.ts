import { parseAppIconStyle, type AppIconStyle } from "./appIconChoice.js";
import { stripUiSettingsSecrets } from "./pluginSecretsCore.js";
import { sanitizeShortcutPrefs, type ShortcutPrefs } from "./shortcutPrefs.js";
import { sanitizeUiSettings } from "./uiSettings.js";
import { sanitizeContactNotes } from "./contactNotesStore.js";
import { sanitizeContactOverrides } from "./contactOverridesStore.js";

export const SETTINGS_ARCHIVE_KIND = "z8l-settings";
export const SETTINGS_ARCHIVE_VERSION = 1;
export const SETTINGS_ARCHIVE_MAX_BYTES = 2_000_000;

const SKIP_UI_KEYS = new Set([
  "z8l.mailSearchRecent",
  "z8l.commandPaletteRecent",
  "z8l.gmailDraftLinks.v1",
  "z8l.gmailLabels",
  "z8l.conversationLabels",
  "z8l.otpAutoArchiveHandled",
]);

export type SettingsArchive = {
  kind: typeof SETTINGS_ARCHIVE_KIND;
  version: typeof SETTINGS_ARCHIVE_VERSION;
  exportedAt: string;
  uiSettings: Record<string, string>;
  shortcuts: ShortcutPrefs | null;
  appIcon: AppIconStyle;
  contactOverrides: Record<string, unknown>;
  contactNotes: Record<string, unknown>;
};

export type SettingsArchiveInput = {
  uiSettings?: unknown;
  shortcuts?: unknown;
  appIcon?: unknown;
  contactOverrides?: unknown;
  contactNotes?: unknown;
  exportedAt?: string;
};

function dropSkippedUiSettings(settings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!SKIP_UI_KEYS.has(key)) out[key] = value;
  }
  return out;
}

export function sanitizeArchiveUiSettings(value: unknown): Record<string, string> {
  return dropSkippedUiSettings(stripUiSettingsSecrets(sanitizeUiSettings(value)));
}

export function buildSettingsArchive(input: SettingsArchiveInput): SettingsArchive {
  const shortcuts =
    input.shortcuts && typeof input.shortcuts === "object" ? sanitizeShortcutPrefs(input.shortcuts) : null;
  return {
    kind: SETTINGS_ARCHIVE_KIND,
    version: SETTINGS_ARCHIVE_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    uiSettings: sanitizeArchiveUiSettings(input.uiSettings),
    shortcuts,
    appIcon: parseAppIconStyle(input.appIcon),
    contactOverrides: sanitizeContactOverrides(input.contactOverrides),
    contactNotes: sanitizeContactNotes(input.contactNotes),
  };
}

export function parseSettingsArchive(text: string): SettingsArchive {
  if (text.length > SETTINGS_ARCHIVE_MAX_BYTES) {
    throw new Error("That settings file is too large.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error("That file is not a z8l settings file.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("That file is not a z8l settings file.");
  }
  const raw = parsed as Record<string, unknown>;
  if (raw.kind !== SETTINGS_ARCHIVE_KIND) {
    throw new Error("That file is not a z8l settings file.");
  }
  if (raw.version !== SETTINGS_ARCHIVE_VERSION) {
    throw new Error("This z8l cannot read that settings file.");
  }
  return buildSettingsArchive({
    uiSettings: raw.uiSettings,
    shortcuts: raw.shortcuts,
    appIcon: raw.appIcon,
    contactOverrides: raw.contactOverrides,
    contactNotes: raw.contactNotes,
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : undefined,
  });
}

export function serializeSettingsArchive(archive: SettingsArchive): string {
  return `${JSON.stringify(archive, null, 2)}\n`;
}

/** Downloads filename for a JSON settings export, dated in local time. */
export function settingsJsonFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `z8l-settings-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}
