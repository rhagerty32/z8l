/**
 * Apply remote settings to localStorage and in-memory stores.
 * Remote writes set an "applying remote" flag so they do not mark keys dirty.
 */
import { reloadAppPrefs } from "./appPrefs.ts";
import { reloadTrafficLights } from "./chrome.ts";
import { reloadColorTheme } from "./colorTheme.ts";
import { reloadContactNotes } from "./contactNotes.ts";
import { reloadContactOverrides } from "./contactOverrides.ts";
import { desktopAPI } from "./desktopApi.ts";
import { reloadEditorSettings } from "./editorSettings.ts";
import { reloadPluginHeaderOrder } from "./pluginHeaderOrder.ts";
import { reloadShortcutsFromStorage } from "./shortcuts.ts";
import { reloadLabelHotkeysFromStorage } from "./store.ts";
import { refreshGoHighLevelStatus, reloadGoHighLevel } from "./gohighlevelStore.ts";
import { reloadGoHighLevelTracked } from "./gohighlevelTracked.ts";
import { refreshHubSpotApi, reloadHubSpot } from "./hubspotStore.ts";
import { reloadHubSpotTracked } from "./hubspotTracked.ts";
import { hydratePluginSecrets, reloadIntegrations } from "./integrations.ts";
import { refreshLinearStatus } from "./linearStore.ts";
import { refreshSlackStatus } from "./slackStore.ts";
import { refreshTickTickStatus } from "./ticktickStore.ts";
import { reloadPinnedReactions } from "./reactionEmoji.ts";
import { reloadPinnedThreads } from "./pinnedThreads.ts";
import { reloadReviewWindow } from "./reviewWindow.ts";
import { reloadSchedulePresets } from "./schedulePresets.ts";
import {
  ACCOUNT_SCOPED_MAC_KEYS,
  canonicalPluginToMac,
  canonicalToMac,
  isSyncedMacKey,
  keysForMacLocalKey,
  macPluginsToCanonical,
  macToCanonical,
  scopedMacKey,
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
let syncAccountEmail = "";

export function isApplyingRemote(): boolean {
  return applyingRemote;
}

export function readLocalSnapshot(accountEmail = ""): LocalSnapshot {
  const out: LocalSnapshot = {};
  if (typeof localStorage === "undefined") return out;
  const scoped = new Set<string>(ACCOUNT_SCOPED_MAC_KEYS);
  for (const key of SYNCED_MAC_KEYS) {
    try {
      // Account-scoped label keys live under key:<email>; fall back to the
      // legacy unscoped value so the first sync migrates it.
      out[key] =
        scoped.has(key) && accountEmail
          ? (localStorage.getItem(scopedMacKey(key, accountEmail)) ?? localStorage.getItem(key))
          : localStorage.getItem(key);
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
  reloadHubSpotTracked();
  reloadGoHighLevelTracked();
  reloadTheme();
  reloadColorTheme();
  reloadPinnedReactions();
  reloadPinnedThreads();
  reloadEditorSettings();
  reloadPluginHeaderOrder();
  reloadTrafficLights();
  reloadShortcutsFromStorage();
  reloadLabelHotkeysFromStorage();
  reloadContactOverrides();
  reloadContactNotes();
  const icon = localStorage.getItem("z8l.appIcon");
  if (icon === "system" || icon === "light" || icon === "dark" || icon === "clear") {
    void desktopAPI()?.setAppIcon?.(icon);
  }
}

export function applyRemoteSettings(rows: CanonicalRow[], accountEmail: string): void {
  applyingRemote = true;
  try {
    let snapshot = readLocalSnapshot(accountEmail);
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
      if (row.plugin_id === "gohighlevel") {
        const locationId = typeof row.settings?.locationId === "string" ? row.settings.locationId.trim() : "";
        if (locationId) void desktopAPI()?.gohighlevelApplyLocationId?.(locationId);
      }
    }
    reloadStores();
  } finally {
    applyingRemote = false;
  }
}

/** Push plugin on/off and GHL location after a token save or clear. */
export function notePluginCredentialsChanged(): void {
  if (applyingRemote || !syncAccountEmail) return;
  notifyLocalChange(syncAccountEmail, "edit");
  const api = desktopAPI();
  if (!api?.settingsSyncNow) return;
  void api.settingsSyncNow().then(() => refreshAfterPluginSync()).catch(() => undefined);
}

export function localSyncPayload(
  accountEmail: string,
  enabled: Partial<Record<PluginConfigRow["plugin_id"], boolean>> = {},
  reason: "edit" | "snapshot" = "snapshot",
) {
  const snapshot = readLocalSnapshot(accountEmail);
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

export async function refreshAfterPluginSync(): Promise<void> {
  await hydratePluginSecrets();
  refreshHubSpotApi();
  void refreshSlackStatus();
  void refreshLinearStatus();
  void refreshTickTickStatus();
  void refreshGoHighLevelStatus();
}

export function startSettingsSyncClient(): void {
  if (started || typeof window === "undefined") return;
  const api = desktopAPI();
  if (!api?.settingsLocalChanged || !api.settingsSyncNow) return;
  started = true;

  let accountEmail = "";
  let watching = false;
  const storage = localStorage;
  const setItem = storage.setItem.bind(storage);
  const removeItem = storage.removeItem.bind(storage);
  const watchEdits = () => {
    if (watching) return;
    watching = true;
    storage.setItem = (key: string, value: string) => {
      setItem(key, value);
      if (isSyncedMacKey(key) && !applyingRemote) notifyLocalChange(accountEmail, "edit");
    };
    storage.removeItem = (key: string) => {
      removeItem(key);
      if (isSyncedMacKey(key) && !applyingRemote) notifyLocalChange(accountEmail, "edit");
    };
  };

  api.onSettingsRemoteApplied?.((payload) => {
    if (payload?.settings) applyRemoteSettings(payload.settings as CanonicalRow[], accountEmail);
    if (payload?.plugins) applyRemotePlugins(payload.plugins as PluginConfigRow[]);
    if (accountEmail) notifyLocalChange(accountEmail, "snapshot");
    void api.settingsRemoteApplied?.({ ok: true });
  });

  const pull = () => {
    if (!accountEmail) return;
    void api.settingsSyncNow?.().then(() => refreshAfterPluginSync()).catch(() => undefined);
  };

  const noteAccount = (email: string | null | undefined) => {
    const next = email?.trim().toLowerCase() ?? "";
    if (next === accountEmail) return;
    accountEmail = next;
    syncAccountEmail = next;
    if (!next) return;
    notifyLocalChange(accountEmail, "snapshot");
    watchEdits();
    pull();
  };

  api.onSnapshot((snapshot) => {
    noteAccount(snapshot.google?.email);
  });
  api.onDelta?.((delta) => {
    noteAccount(delta.google?.email);
  });
  void api.bootstrap?.().then((snapshot) => {
    noteAccount(snapshot.google?.email);
  }).catch(() => undefined);
  void api.appIcon?.().then((style) => {
    if (!style) return;
    try {
      if (localStorage.getItem("z8l.appIcon") !== style) {
        applyingRemote = true;
        try {
          localStorage.setItem("z8l.appIcon", style);
        } finally {
          applyingRemote = false;
        }
      }
    } catch {
      /* storage blocked */
    }
  }).catch(() => undefined);

  window.addEventListener("focus", pull);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pull();
  });
  window.setInterval(pull, 15 * 60 * 1000);
}

export function touchedKeysFromLocal(localKey: string): string[] {
  return keysForMacLocalKey(localKey);
}
