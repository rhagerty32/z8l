/**
 * Apply remote settings to localStorage and in-memory stores.
 * Remote writes set an "applying remote" flag so they do not mark keys dirty.
 */
import { reloadAppPrefs } from "./appPrefs.ts";
import { reloadColorTheme } from "./colorTheme.ts";
import { desktopAPI } from "./desktopApi.ts";
import { reloadGoHighLevel } from "./gohighlevelStore.ts";
import { reloadHubSpot } from "./hubspotStore.ts";
import { reloadIntegrations } from "./integrations.ts";
import { reloadPinnedReactions } from "./reactionEmoji.ts";
import { reloadReviewWindow } from "./reviewWindow.ts";
import { reloadSchedulePresets } from "./schedulePresets.ts";
import {
  canonicalPluginToMac,
  canonicalToMac,
  isSyncedMacKey,
  keysForMacLocalKey,
  macPluginsToCanonical,
  macToCanonical,
  SYNCED_MAC_KEYS,
  type CanonicalRow,
  type LocalSnapshot,
  type PluginConfigRow,
} from "./settingsSyncMap.ts";
import { reloadLibrary } from "./signatureStore.ts";
import { reloadSlashSnippets } from "./slashCommands.ts";
import { reloadTheme } from "./theme.ts";

let applyingRemote = false;
let started = false;
let held: Record<string, unknown> = {};
let teamNames: Record<string, string> = {};
let snippetNames: Record<string, string> = {};

export function isApplyingRemote(): boolean {
  return applyingRemote;
}

export function readLocalSnapshot(): LocalSnapshot {
  const out: LocalSnapshot = {};
  if (typeof localStorage === "undefined") return out;
  for (const key of SYNCED_MAC_KEYS) {
    try {
      out[key] = localStorage.getItem(key);
    } catch {
      out[key] = null;
    }
  }
  return out;
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage full or blocked */
  }
}

function reloadStores(): void {
  reloadAppPrefs();
  reloadLibrary();
  reloadSlashSnippets();
  reloadSchedulePresets();
  reloadReviewWindow();
  reloadIntegrations();
  reloadHubSpot();
  reloadGoHighLevel();
  reloadTheme();
  reloadColorTheme();
  reloadPinnedReactions();
}

export function applyRemoteSettings(rows: CanonicalRow[], accountEmail: string): void {
  applyingRemote = true;
  try {
    let snapshot = readLocalSnapshot();
    for (const row of rows) {
      if (row.setting_key === "team.members" && Array.isArray(row.value)) {
        for (const item of row.value) {
          if (item && typeof item === "object" && typeof (item as { email?: unknown }).email === "string") {
            const email = String((item as { email: string }).email).toLowerCase();
            const name = typeof (item as { name?: unknown }).name === "string" ? (item as { name: string }).name : "";
            if (name) teamNames[email] = name;
          }
        }
      }
      if (row.setting_key === "snippets.list" && Array.isArray(row.value)) {
        for (const item of row.value) {
          if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
            const name = typeof (item as { name?: unknown }).name === "string" ? (item as { name: string }).name : "";
            if (name) snippetNames[(item as { id: string }).id] = name;
          }
        }
      }
      const applied = canonicalToMac(row, snapshot, { accountEmail, teamNames, snippetNames, held });
      if (applied.held !== undefined) held[row.setting_key] = applied.held;
      for (const write of applied.writes) {
        writeLocal(write.key, write.value);
        snapshot = { ...snapshot, [write.key]: write.value };
      }
    }
    reloadStores();
  } finally {
    applyingRemote = false;
  }
}

export function applyRemotePlugins(rows: PluginConfigRow[]): void {
  applyingRemote = true;
  try {
    let snapshot = readLocalSnapshot();
    for (const row of rows) {
      for (const write of canonicalPluginToMac(row, snapshot)) {
        writeLocal(write.key, write.value);
        snapshot = { ...snapshot, [write.key]: write.value };
      }
    }
    reloadStores();
  } finally {
    applyingRemote = false;
  }
}

export function localSyncPayload(
  accountEmail: string,
  enabled: Partial<Record<PluginConfigRow["plugin_id"], boolean>> = {},
  reason: "edit" | "snapshot" = "snapshot",
) {
  const snapshot = readLocalSnapshot();
  return {
    accountEmail,
    settings: macToCanonical(snapshot, { accountEmail, teamNames, snippetNames, held }),
    plugins: macPluginsToCanonical(snapshot, { enabled }),
    held,
    reason,
  };
}

function notifyLocalChange(accountEmail: string, reason: "edit" | "snapshot"): void {
  if (applyingRemote) return;
  const api = desktopAPI();
  if (!api?.settingsLocalChanged) return;
  void api.settingsLocalChanged(localSyncPayload(accountEmail, {}, reason)).catch(() => undefined);
}

export function startSettingsSyncClient(): void {
  if (started || typeof window === "undefined") return;
  const api = desktopAPI();
  if (!api?.settingsLocalChanged || !api.settingsSyncNow) return;
  started = true;

  let accountEmail = "";
  const storage = localStorage;
  const setItem = storage.setItem.bind(storage);
  const removeItem = storage.removeItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    setItem(key, value);
    if (isSyncedMacKey(key) && !applyingRemote) notifyLocalChange(accountEmail, "edit");
  };
  storage.removeItem = (key: string) => {
    removeItem(key);
    if (isSyncedMacKey(key) && !applyingRemote) notifyLocalChange(accountEmail, "edit");
  };

  api.onSettingsRemoteApplied?.((payload) => {
    if (payload?.settings) applyRemoteSettings(payload.settings as CanonicalRow[], accountEmail);
    if (payload?.plugins) applyRemotePlugins(payload.plugins as PluginConfigRow[]);
    void api.settingsRemoteApplied?.({ ok: true });
  });

  const pull = () => {
    if (!accountEmail) return;
    void api.settingsSyncNow?.().catch(() => undefined);
  };

  api.onSnapshot((snapshot) => {
    const next = snapshot.google?.email?.trim().toLowerCase() ?? "";
    const signedIn = Boolean(next);
    if (next !== accountEmail) {
      accountEmail = next;
      if (signedIn) {
        notifyLocalChange(accountEmail, "snapshot");
        pull();
      }
    }
  });

  window.addEventListener("focus", pull);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pull();
  });
  window.setInterval(pull, 15 * 60 * 1000);
}

export function touchedKeysFromLocal(localKey: string): string[] {
  return keysForMacLocalKey(localKey);
}
