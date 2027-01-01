import type { IpcMain } from "electron";
import { timedFetch } from "./fetchTimeout.js";
import { relayConfig, uiPreviewConfig } from "./config.js";
import { validAccessToken } from "./oauth.js";
import { tokenStore } from "./tokenStore.js";
import { settingsSyncStatePath } from "./paths.js";
import { SettingsCloud } from "./settingsCloud.js";
import { SettingsSync, type LocalSettingsPayload } from "./settingsSync.js";
import { grokKeyStore, museKeyStore } from "./pluginSecrets.js";
import { hubspotTokenStore } from "./hubspotToken.js";
import { slackTokenStore } from "./slackToken.js";
import { linearTokenStore } from "./linearToken.js";
import { ticktickTokenStore } from "./ticktickToken.js";
import { applyGoHighLevelLocationId } from "./gohighlevelApi.js";
import { gohighlevelTokenStore } from "./gohighlevelToken.js";
import { broadcastToWindows } from "./ipcSend.js";
import { PluginSecretsSync, setPluginSecretsSync } from "./pluginSecretsSync.js";
import { clipboard } from "electron";

let cloud: SettingsCloud | null = null;
let sync: SettingsSync | null = null;
let secrets: PluginSecretsSync | null = null;
let pullTimer: ReturnType<typeof setInterval> | null = null;

function settingsCloud(): SettingsCloud {
  cloud ??= new SettingsCloud({
    config: uiPreviewConfig.isEnabled() ? null : relayConfig.get(),
    account: () => tokenStore.load()?.email ?? null,
    accessToken: () => validAccessToken(),
    fetch: (url, init) => timedFetch(url, init),
    nowSec: () => Math.floor(Date.now() / 1000),
  });
  return cloud;
}

function localPluginEnabled(): Record<string, boolean> {
  return {
    grok: Boolean(grokKeyStore.load()),
    muse: Boolean(museKeyStore.load()),
    hubspot: hubspotTokenStore.configured(),
    slack: slackTokenStore.configured(),
    linear: linearTokenStore.configured(),
    ticktick: ticktickTokenStore.configured(),
    gohighlevel: gohighlevelTokenStore.configured(),
  };
}

function overlayEnabled(payload: LocalSettingsPayload): LocalSettingsPayload {
  const enabled = localPluginEnabled();
  const ghlLocationId = gohighlevelTokenStore.load()?.locationId?.trim() ?? "";
  return {
    ...payload,
    plugins: payload.plugins.map((row) => ({
      ...row,
      enabled: row.plugin_id === "grok" || row.plugin_id === "muse" ? row.enabled : Boolean(enabled[row.plugin_id]),
      settings:
        row.plugin_id === "gohighlevel" && ghlLocationId
          ? { ...row.settings, locationId: ghlLocationId }
          : row.settings,
    })),
  };
}

function settingsSync(deviceId: () => string): SettingsSync {
  sync ??= new SettingsSync({
    cloud: settingsCloud(),
    statePath: settingsSyncStatePath(),
    account: () => tokenStore.load()?.email ?? null,
    deviceId,
    nowIso: () => new Date().toISOString(),
    onRemote: (payload) => {
      for (const row of payload.plugins) {
        if (row.plugin_id !== "gohighlevel") continue;
        const locationId = typeof row.settings?.locationId === "string" ? row.settings.locationId : "";
        if (locationId.trim()) void applyGoHighLevelLocationId(locationId);
      }
      broadcastToWindows("z8l:settings-remote-applied", payload);
    },
    log: (message) => console.log(`[z8l] ${message}`),
  });
  return sync;
}

function pluginSecrets(deviceId: () => string): PluginSecretsSync {
  secrets ??= new PluginSecretsSync(settingsCloud(), settingsSync(deviceId), (message) => console.log(`[z8l] ${message}`));
  setPluginSecretsSync(secrets);
  return secrets;
}

function asPayload(value: unknown): LocalSettingsPayload | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<LocalSettingsPayload>;
  if (typeof raw.accountEmail !== "string" || !Array.isArray(raw.settings) || !Array.isArray(raw.plugins)) return null;
  return {
    accountEmail: raw.accountEmail,
    settings: raw.settings,
    plugins: raw.plugins,
    held: raw.held,
    reason: raw.reason === "edit" ? "edit" : "snapshot",
  };
}

export function registerSettingsSyncIpc(ipcMain: IpcMain, deviceId: () => string): void {
  const engine = () => settingsSync(deviceId);
  ipcMain.handle("z8l:settings-sync-status", () => engine().status());
  ipcMain.handle("z8l:settings-sync-now", async () => {
    if (!tokenStore.load()?.email) return engine().status();
    await engine().syncNow();
    await pluginSecrets(deviceId).syncNow();
    return engine().status();
  });
  ipcMain.handle("z8l:settings-local-changed", (_event, payload: unknown) => {
    const parsed = asPayload(payload);
    if (!parsed) return engine().status();
    engine().localChanged(overlayEnabled(parsed));
    return engine().status();
  });
  ipcMain.handle("z8l:settings-remote-applied", () => engine().status());

  if (!pullTimer) {
    pullTimer = setInterval(() => {
      if (!tokenStore.load()?.email) return;
      void engine().syncNow().then(() => pluginSecrets(deviceId).syncNow());
    }, 15 * 60 * 1000);
  }

  ipcMain.handle("z8l:plugin-key-sync-status", () => pluginSecrets(deviceId).status());
  ipcMain.handle("z8l:plugin-key-sync-enable", () => pluginSecrets(deviceId).enable());
  ipcMain.handle("z8l:plugin-key-sync-qr", () => pluginSecrets(deviceId).showQrPayload());
  ipcMain.handle("z8l:plugin-key-sync-recovery", () => pluginSecrets(deviceId).showRecoveryKey());
  ipcMain.handle("z8l:plugin-key-sync-enter-recovery", (_event, value: unknown, replace: unknown) =>
    pluginSecrets(deviceId).enterRecoveryKey(String(value ?? ""), replace === true),
  );
  ipcMain.handle("z8l:plugin-key-sync-enter-qr", (_event, value: unknown, replace: unknown) =>
    pluginSecrets(deviceId).enterQrPayload(String(value ?? ""), replace === true),
  );
  ipcMain.handle("z8l:plugin-key-sync-reset", () => pluginSecrets(deviceId).reset());
  ipcMain.handle("z8l:plugin-key-sync-copy-recovery", () => {
    const key = pluginSecrets(deviceId).showRecoveryKey();
    if (!key) return false;
    clipboard.writeText(key);
    return true;
  });
}

export function stopSettingsSync(): void {
  sync?.stop();
  settingsCloud().reset();
  setPluginSecretsSync(null);
  secrets = null;
}
