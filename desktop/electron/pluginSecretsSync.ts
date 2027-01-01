import { randomBytes } from "node:crypto";
import { gohighlevelTokenStore } from "./gohighlevelToken.js";
import { hubspotTokenStore } from "./hubspotToken.js";
import { linearTokenStore } from "./linearToken.js";
import { grokKeyStore, museKeyStore } from "./pluginSecrets.js";
import {
  buildQrPayload,
  decryptPluginSecrets,
  decodeRecoveryKey,
  encodeRecoveryKey,
  encryptPluginSecrets,
  keyFingerprint,
  parseQrPayload,
  type PluginId,
} from "./pluginSyncCrypto.js";
import { encryptionAvailable, loadMasterKey, saveMasterKey } from "./pluginSyncKeyStore.js";
import { newestCursor } from "./settingsSyncCore.js";
import type { SettingsCloud } from "./settingsCloud.js";
import type { SettingsSync } from "./settingsSync.js";
import { slackTokenStore } from "./slackToken.js";
import { ticktickTokenStore } from "./ticktickToken.js";

export type { PluginId };

export type PluginKeySyncStatus = {
  encryptionAvailable: boolean;
  paired: boolean;
  needsPairing: boolean;
  mismatch: boolean;
  decryptFailed: boolean;
  message: string | null;
  keyVersion: number | null;
  fingerprint: string | null;
};

const PLUGIN_IDS: PluginId[] = ["grok", "muse", "hubspot", "slack", "linear", "ticktick", "gohighlevel"];

function isPluginId(value: string): value is PluginId {
  return (PLUGIN_IDS as string[]).includes(value);
}

export function readLocalPluginSecrets(plugin: PluginId): Record<string, string> {
  if (plugin === "grok") {
    const key = grokKeyStore.load()?.trim() ?? "";
    return key ? { default: key } : {};
  }
  if (plugin === "muse") {
    const key = museKeyStore.load()?.trim() ?? "";
    return key ? { "": key } : {};
  }
  if (plugin === "hubspot") {
    const key = hubspotTokenStore.load()?.trim() ?? "";
    return key ? { "": key } : {};
  }
  if (plugin === "ticktick") {
    const key = ticktickTokenStore.load()?.trim() ?? "";
    return key ? { "": key } : {};
  }
  if (plugin === "slack") {
    const session = slackTokenStore.load();
    return session ? { "": JSON.stringify(session) } : {};
  }
  if (plugin === "linear") {
    const session = linearTokenStore.load();
    return session ? { "": JSON.stringify(session) } : {};
  }
  const creds = gohighlevelTokenStore.load();
  return creds?.token ? { "": JSON.stringify({ token: creds.token, locationId: creds.locationId }) } : {};
}

function parseGoHighLevelSecret(secret: string): { token: string; locationId: string } {
  try {
    const parsed = JSON.parse(secret) as { token?: unknown; locationId?: unknown };
    if (parsed && typeof parsed === "object" && typeof parsed.token === "string") {
      return {
        token: parsed.token,
        locationId: typeof parsed.locationId === "string" ? parsed.locationId : "",
      };
    }
  } catch {
    /* legacy rows stored the raw token */
  }
  return { token: secret, locationId: "" };
}

export function writeLocalPluginSecrets(plugin: PluginId, secrets: Record<string, string>): void {
  if (plugin === "grok") {
    const key = secrets.default ?? Object.values(secrets)[0] ?? "";
    grokKeyStore.save(key);
    return;
  }
  const secret = secrets[""] ?? Object.values(secrets)[0] ?? "";
  if (plugin === "muse") museKeyStore.save(secret);
  else if (plugin === "hubspot") hubspotTokenStore.save(secret);
  else if (plugin === "ticktick") ticktickTokenStore.save(secret);
  else if (plugin === "slack") {
    try {
      slackTokenStore.save(JSON.parse(secret) as { accessToken: string; userId: string; teamId: string; teamName: string; userName: string });
    } catch {
      slackTokenStore.save({ accessToken: secret, userId: "", teamId: "", teamName: "", userName: "" });
    }
  } else if (plugin === "linear") {
    try {
      linearTokenStore.save(JSON.parse(secret) as { accessToken: string; userId: string; userName: string; organizationName: string });
    } catch {
      linearTokenStore.save({ accessToken: secret, userId: "", userName: "", organizationName: "" });
    }
  } else if (plugin === "gohighlevel") {
    const current = gohighlevelTokenStore.load();
    const parsed = parseGoHighLevelSecret(secret);
    gohighlevelTokenStore.save({
      token: parsed.token,
      locationId: parsed.locationId || current?.locationId || "",
    });
  }
}

function clearLocalPluginSecrets(plugin: PluginId): void {
  if (plugin === "grok") grokKeyStore.save("");
  else if (plugin === "muse") museKeyStore.save("");
  else if (plugin === "hubspot") hubspotTokenStore.clear();
  else if (plugin === "slack") slackTokenStore.clear();
  else if (plugin === "linear") linearTokenStore.clear();
  else if (plugin === "ticktick") ticktickTokenStore.clear();
  else gohighlevelTokenStore.clear();
}

export class PluginSecretsSync {
  private mismatch = false;
  private decryptFailed = false;
  private needsPairing = false;

  constructor(
    private readonly cloud: SettingsCloud,
    private readonly settings: SettingsSync,
    private readonly log?: (message: string) => void,
  ) {}

  status(): PluginKeySyncStatus {
    const stored = loadMasterKey();
    let message: string | null = null;
    if (!encryptionAvailable()) message = "This Mac cannot store a sync key.";
    else if (this.mismatch) message = "This device has a different sync key.";
    else if (this.decryptFailed) message = "A synced plugin key could not be read.";
    else if (this.needsPairing) message = "Pair this device to sync plugin keys.";
    return {
      encryptionAvailable: encryptionAvailable(),
      paired: Boolean(stored),
      needsPairing: this.needsPairing,
      mismatch: this.mismatch,
      decryptFailed: this.decryptFailed,
      message,
      keyVersion: stored?.keyVersion ?? null,
      fingerprint: stored ? keyFingerprint(stored.key) : null,
    };
  }

  async enable(): Promise<PluginKeySyncStatus> {
    if (!encryptionAvailable()) return this.status();
    if (loadMasterKey()) {
      await this.syncNow(true);
      return this.status();
    }
    if (!this.cloud.configured() || !this.cloud.signedIn()) return this.status();
    const rows = await this.cloud.pullPluginSecrets("");
    if (rows.length > 0) {
      this.needsPairing = true;
      return this.status();
    }
    const key = new Uint8Array(randomBytes(32));
    saveMasterKey(key, 1);
    this.needsPairing = false;
    this.mismatch = false;
    await this.uploadAllLocal();
    return this.status();
  }

  showQrPayload(): string | null {
    const stored = loadMasterKey();
    if (!stored) return null;
    return buildQrPayload(stored.key, stored.keyVersion);
  }

  showRecoveryKey(): string | null {
    const stored = loadMasterKey();
    if (!stored) return null;
    return encodeRecoveryKey(stored.key);
  }

  async enterRecoveryKey(raw: string, replace = false): Promise<PluginKeySyncStatus> {
    const key = decodeRecoveryKey(raw);
    return this.acceptKey(key, 1, replace);
  }

  async enterQrPayload(payload: string, replace = false): Promise<PluginKeySyncStatus> {
    const parsed = parseQrPayload(payload);
    return this.acceptKey(parsed.key, parsed.keyVersion, replace);
  }

  async reset(): Promise<PluginKeySyncStatus> {
    if (!encryptionAvailable()) return this.status();
    const previous = loadMasterKey();
    const nextVersion = (previous?.keyVersion ?? 0) + 1;
    if (this.cloud.configured() && this.cloud.signedIn()) {
      const userId = await this.cloud.userId();
      await this.cloud.deleteAllPluginSecrets(userId);
    }
    const key = new Uint8Array(randomBytes(32));
    saveMasterKey(key, nextVersion);
    const state = this.settings.snapshotState();
    state.cursorSecrets = "";
    state.keyFingerprint = keyFingerprint(key);
    state.keyVersion = nextVersion;
    state.secretSeen = {};
    this.settings.replaceState(state);
    this.mismatch = false;
    this.decryptFailed = false;
    this.needsPairing = false;
    await this.uploadAllLocal();
    return this.status();
  }

  async afterLocalChange(plugin: PluginId): Promise<void> {
    const secrets = readLocalPluginSecrets(plugin);
    if (Object.keys(secrets).length === 0) {
      await this.afterLocalClear(plugin);
      return;
    }
    const stored = loadMasterKey();
    if (!stored || this.mismatch) {
      this.queue(plugin);
      return;
    }
    try {
      await this.uploadPlugin(plugin, secrets, stored.key, stored.keyVersion);
    } catch {
      this.queue(plugin);
      this.log?.(`plugin secret upload failed ${plugin}`);
    }
  }

  async afterLocalClear(plugin: PluginId, secretName?: string): Promise<void> {
    if (plugin === "grok" && secretName && secretName !== "default") {
      const current = readLocalPluginSecrets("grok");
      delete current[secretName];
      if (Object.keys(current).length > 0) {
        writeLocalPluginSecrets("grok", current);
        await this.afterLocalChange("grok");
        return;
      }
    }
    if (plugin !== "grok" || !secretName || secretName === "default") clearLocalPluginSecrets(plugin);
    const stored = loadMasterKey();
    if (!stored || !this.cloud.configured() || !this.cloud.signedIn()) {
      this.queue(`delete:${plugin}`);
      return;
    }
    try {
      await this.cloud.deletePluginSecret(plugin);
      await this.pushHasSecret(plugin, false);
    } catch {
      this.queue(`delete:${plugin}`);
      this.log?.(`plugin secret delete failed ${plugin}`);
    }
  }

  async syncNow(pullAll = false): Promise<void> {
    if (!this.cloud.configured() || !this.cloud.signedIn()) return;
    const stored = loadMasterKey();
    const state = this.settings.snapshotState();
    let rows: Record<string, unknown>[] = [];
    try {
      rows = await this.cloud.pullPluginSecrets(pullAll || !stored ? "" : state.cursorSecrets);
    } catch {
      this.log?.("plugin secret pull failed");
      return;
    }
    if (!stored) {
      if (rows.length > 0) this.needsPairing = true;
      return;
    }
    const userId = await this.cloud.userId();
    const fingerprint = keyFingerprint(stored.key);
    for (const raw of rows) {
      const pluginId = typeof raw.plugin_id === "string" ? raw.plugin_id : "";
      if (!isPluginId(pluginId)) continue;
      const fp = typeof raw.key_fingerprint === "string" ? raw.key_fingerprint : "";
      if (fp && fp !== fingerprint) {
        this.mismatch = true;
        this.log?.(`plugin secret fingerprint mismatch ${pluginId}`);
        continue;
      }
      try {
        const secrets = decryptPluginSecrets(
          stored.key,
          {
            ciphertext: String(raw.ciphertext ?? ""),
            nonce: String(raw.nonce ?? ""),
            key_fingerprint: fp,
            key_version: typeof raw.key_version === "number" ? raw.key_version : 1,
            plugin_id: pluginId,
          },
          userId,
        );
        const cloudAt = typeof raw.updated_at === "string" ? raw.updated_at : "";
        const localAt = state.secretSeen[pluginId] ?? "";
        if (!localAt || cloudAt >= localAt) {
          writeLocalPluginSecrets(pluginId, secrets);
          state.secretSeen[pluginId] = cloudAt;
        }
      } catch {
        this.decryptFailed = true;
        this.log?.(`plugin secret decrypt failed ${pluginId}`);
      }
    }
    state.cursorSecrets = newestCursor(
      rows.map((row) => ({ server_updated_at: typeof row.server_updated_at === "string" ? row.server_updated_at : undefined })),
      state.cursorSecrets,
    );
    state.keyFingerprint = fingerprint;
    state.keyVersion = stored.keyVersion;
    this.settings.replaceState(state);
    if (!this.mismatch) await this.flushPending();
  }

  private async acceptKey(key: Uint8Array, keyVersion: number, replace: boolean): Promise<PluginKeySyncStatus> {
    if (!encryptionAvailable()) return this.status();
    const fingerprint = keyFingerprint(key);
    if (this.cloud.configured() && this.cloud.signedIn()) {
      const rows = await this.cloud.pullPluginSecrets("");
      const other = rows.find((row) => typeof row.key_fingerprint === "string" && row.key_fingerprint !== fingerprint);
      if (other && !replace) {
        this.mismatch = true;
        return this.status();
      }
    }
    saveMasterKey(key, keyVersion);
    this.mismatch = false;
    this.decryptFailed = false;
    this.needsPairing = false;
    await this.syncNow(true);
    await this.uploadMissing();
    return this.status();
  }

  private queue(item: string): void {
    const state = this.settings.snapshotState();
    if (!state.pendingSecrets.includes(item)) state.pendingSecrets.push(item);
    this.settings.replaceState(state);
  }

  private async flushPending(): Promise<void> {
    const state = this.settings.snapshotState();
    const pending = [...state.pendingSecrets];
    state.pendingSecrets = [];
    this.settings.replaceState(state);
    for (const item of pending) {
      if (item.startsWith("delete:")) await this.afterLocalClear(item.slice(7) as PluginId);
      else await this.afterLocalChange(item as PluginId);
    }
  }

  private async uploadAllLocal(): Promise<void> {
    for (const plugin of PLUGIN_IDS) {
      if (Object.keys(readLocalPluginSecrets(plugin)).length > 0) await this.afterLocalChange(plugin);
    }
  }

  private async uploadMissing(): Promise<void> {
    const rows = await this.cloud.pullPluginSecrets("");
    const have = new Set(rows.map((row) => String(row.plugin_id ?? "")));
    for (const plugin of PLUGIN_IDS) {
      if (!have.has(plugin) && Object.keys(readLocalPluginSecrets(plugin)).length > 0) await this.afterLocalChange(plugin);
    }
  }

  private async uploadPlugin(plugin: PluginId, secrets: Record<string, string>, key: Uint8Array, keyVersion: number): Promise<void> {
    if (!this.cloud.configured() || !this.cloud.signedIn()) {
      this.queue(plugin);
      return;
    }
    const userId = await this.cloud.userId();
    const encrypted = encryptPluginSecrets(key, new Uint8Array(randomBytes(12)), userId, plugin, keyVersion, secrets);
    const now = new Date().toISOString();
    await this.cloud.pushPluginSecret({
      user_id: userId,
      plugin_id: plugin,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      key_fingerprint: encrypted.key_fingerprint,
      key_version: encrypted.key_version,
      updated_at: now,
      updated_by_device: this.settings.snapshotState().deviceId,
    });
    const state = this.settings.snapshotState();
    state.secretSeen[plugin] = now;
    this.settings.replaceState(state);
    await this.pushHasSecret(plugin, true);
  }

  private async pushHasSecret(plugin: PluginId, hasSecret: boolean): Promise<void> {
    if (!this.cloud.configured() || !this.cloud.signedIn()) return;
    await this.cloud.patchPluginSecretFlags(plugin, hasSecret, new Date().toISOString());
  }
}

let current: PluginSecretsSync | null = null;

export function setPluginSecretsSync(sync: PluginSecretsSync | null): void {
  current = sync;
}

export function pluginSecretsSync(): PluginSecretsSync | null {
  return current;
}

export function notePluginSecretChanged(plugin: PluginId): void {
  void pluginSecretsSync()?.afterLocalChange(plugin);
}

export function notePluginSecretCleared(plugin: PluginId, secretName?: string): void {
  void pluginSecretsSync()?.afterLocalClear(plugin, secretName);
}
