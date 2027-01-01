import fs from "node:fs";
import { writeFileAtomic } from "./atomicFile.js";
import { randomUUID } from "node:crypto";
import {
  emptySyncState,
  isListKey,
  keyId,
  lastWriteWins,
  mergeListValues,
  mergeSchedulePresets,
  newestCursor,
  type CloudPluginRow,
  type CloudSettingRow,
  type SyncState,
} from "./settingsSyncCore.js";
import { SettingsCloud } from "./settingsCloud.js";

export type LocalSettingsPayload = {
  accountEmail: string;
  settings: { scope: string; setting_key: string; value: unknown }[];
  plugins: { plugin_id: string; enabled: boolean; settings: Record<string, unknown> }[];
  held?: Record<string, unknown>;
  reason?: "edit" | "snapshot";
};

export type SettingsSyncDeps = {
  cloud: SettingsCloud;
  statePath: string;
  account(): string | null;
  deviceId(): string;
  nowIso(): string;
  onRemote(payload: { settings: CloudSettingRow[]; plugins: CloudPluginRow[] }): void;
  log?(message: string): void;
};

const PUSH_DELAY_MS = 2000;
const BACKOFF_MS = [5000, 15000, 60000, 300000];

function readState(path: string, deviceId: string): SyncState {
  try {
    const parsed = JSON.parse(fs.readFileSync(path, "utf8")) as Partial<SyncState>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad settings sync state");
    return {
      ...emptySyncState(deviceId),
      ...parsed,
      deviceId: parsed.deviceId || deviceId,
      keys: parsed.keys ?? {},
      pluginKeys: parsed.pluginKeys ?? {},
      touched: Array.isArray(parsed.touched) ? parsed.touched : [],
      held: parsed.held ?? {},
      cursorSecrets: typeof parsed.cursorSecrets === "string" ? parsed.cursorSecrets : "",
      keyFingerprint: typeof parsed.keyFingerprint === "string" ? parsed.keyFingerprint : null,
      keyVersion: typeof parsed.keyVersion === "number" ? parsed.keyVersion : 1,
      secretSeen: parsed.secretSeen ?? {},
      pendingSecrets: Array.isArray(parsed.pendingSecrets) ? parsed.pendingSecrets : [],
    };
  } catch (error) {
    // Corrupt state resets dirty/cursors; keep the damaged file for
    // salvage instead of silently overwriting it on the next persist.
    if ((error as { code?: string })?.code !== "ENOENT") {
      try {
        fs.renameSync(path, `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`);
      } catch { /* already gone */ }
    }
    return emptySyncState(deviceId);
  }
}

function writeState(path: string, state: SyncState): void {
  writeFileAtomic(path, JSON.stringify(state), 0o600);
}

const FIRST_SYNC_DEFAULTS: Record<string, unknown> = {
  "behavior.mention_drop_cc": true,
  "behavior.quoted_text": "chips",
  "behavior.modified_send": "review",
  "behavior.otp_auto_archive": true,
  "behavior.waiting_enabled": true,
  "display.density": "compact",
  "display.avatars": true,
  "display.preview_length": "medium",
  "display.avatar_fill": true,
  "home.labels_on_home": false,
  "appearance.theme_mode": "dark",
  "mac.sidebar_open": true,
  "mac.conversation_list_open": true,
  "mac.inspector_open": true,
  "mac.sidebar_width": 216,
  "mac.conversation_list_width": 360,
  "mac.inspector_width": 220,
  "mac.desktop_notifications": true,
  "mac.dock_unread_badge": true,
  "mac.unread_accent": "blue",
  "mac.outgoing_accent": "z8l",
  "mac.legacy_sent_mailbox": false,
  "mac.thread_run_style": "spine",
  "mac.thread_width": "comfortable",
  "mac.thread_auto_digest": true,
  "mac.inbox_sort_mode": "z8l",
  "mac.waiting_dismiss_control": "done",
  "mac.thread_split_ratio": 0.5,
  "mac.thread_split_col1": 1 / 3,
  "mac.thread_split_row": 0.5,
  "mac.copy_shortcut_target": "thread",
  "mac.thread_double_click": "none",
  "mac.thread_middle_click": "none",
  "mac.collapsed_label_ids": [],
  "mac.row_quick_actions": { top: "archive", bottom: "todo" },
  "mac.layout_mode": "horizontal",
  "mac.layout_trigger": "display",
  "mac.layout_manual_vertical": false,
  "mac.layout_width_breakpoint": 1200,
  "mac.vertical_split_ratio": 0.4,
  "mac.backfill": { mode: "threads", threads: 5000 },
  "mac.glass_opacity": 80,
  "mac.drive_folder_mode": "always",
  "mac.composer_during_preview": true,
  "mac.crash_reports": false,
  "mac.usage_stats": false,
  "mac.telemetry_consent_version": 0,
  "mac.traffic_lights": false,
  "mac.label_hotkeys": {},
  "mac.plugin_header_order": [],
  "mac.editor_settings": { showBold: true, showUnderline: true, showItalic: true, showStrikethrough: true, showSize: true, defaultSize: "p" },
  "mac.shortcuts": { version: 1, bindings: {}, labels: {} },
  "mac.contact_overrides": {},
  "mac.contact_notes": {},
  "mac.app_icon": "system",
};

const MAX_SETTING_BYTES = 65536;

function settingFits(value: unknown): boolean {
  try {
    return JSON.stringify(value).length <= MAX_SETTING_BYTES;
  } catch {
    return false;
  }
}

function looksUnset(settingKey: string, value: unknown): boolean {
  if (value == null) return true;
  if (settingKey in FIRST_SYNC_DEFAULTS && JSON.stringify(value) === JSON.stringify(FIRST_SYNC_DEFAULTS[settingKey])) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (
    settingKey === "muted.senders" ||
    settingKey === "muted.threads" ||
    settingKey === "hubspot.tracked" ||
    settingKey === "gohighlevel.tracked"
  ) {
    const items = value && typeof value === "object" && Array.isArray((value as { items?: unknown }).items) ? (value as { items: unknown[] }).items : [];
    return items.length === 0;
  }
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

function pluginLooksSet(row: { enabled: boolean; settings: Record<string, unknown> }): boolean {
  if (row.enabled) return true;
  const settings = row.settings;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  if (["postUrl", "watchUrl", "jobsUrl", "ackUrl", "bccAddress", "defaultTeamId", "teamId", "locationId", "workspace", "user", "channel", "channelId", "list", "listId"].some((key) => text(settings[key]))) {
    return true;
  }
  const bots = Array.isArray(settings.bots) ? settings.bots : [];
  return bots.some((bot) => bot && typeof bot === "object" && text((bot as { postUrl?: unknown }).postUrl));
}

function asSetting(row: Record<string, unknown>): CloudSettingRow | null {
  if (typeof row.scope !== "string" || typeof row.setting_key !== "string" || typeof row.updated_at !== "string") return null;
  return {
    scope: row.scope,
    setting_key: row.setting_key,
    value: row.value,
    updated_at: row.updated_at,
    updated_by_device: typeof row.updated_by_device === "string" ? row.updated_by_device : "",
    deleted: row.deleted === true,
    server_updated_at: typeof row.server_updated_at === "string" ? row.server_updated_at : undefined,
  };
}

function asPlugin(row: Record<string, unknown>): CloudPluginRow | null {
  if (typeof row.plugin_id !== "string" || typeof row.updated_at !== "string") return null;
  return {
    plugin_id: row.plugin_id,
    enabled: row.enabled === true,
    settings: row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {},
    has_secret: row.has_secret === true,
    secret_updated_at: typeof row.secret_updated_at === "string" ? row.secret_updated_at : null,
    updated_at: row.updated_at,
    updated_by_device: typeof row.updated_by_device === "string" ? row.updated_by_device : "",
    server_updated_at: typeof row.server_updated_at === "string" ? row.server_updated_at : undefined,
  };
}

export class SettingsSync {
  private state: SyncState;
  private local: LocalSettingsPayload | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 0;
  private running = false;
  private rerunRequested = false;
  private lastError: string | null = null;
  /** Last-seen local values, so an edit marks only the keys it changed. */
  private baseline = new Map<string, string>();
  private pluginBaseline = new Map<string, string>();

  constructor(private readonly deps: SettingsSyncDeps) {
    const deviceId = deps.deviceId() || randomUUID();
    this.state = readState(deps.statePath, deviceId);
    if (!this.state.deviceId) this.state.deviceId = deviceId;
  }

  status(): { configured: boolean; signedIn: boolean; firstSyncDone: boolean; dirty: number; lastError: string | null } {
    this.ensureAccount();
    const dirty = Object.values(this.state.keys).filter((item) => item.dirty).length + Object.values(this.state.pluginKeys).filter((item) => item.dirty).length;
    return {
      configured: this.deps.cloud.configured(),
      signedIn: Boolean(this.deps.account()),
      firstSyncDone: this.state.firstSyncDone,
      dirty,
      lastError: this.lastError,
    };
  }

  snapshotState(): SyncState {
    this.ensureAccount();
    return this.state;
  }

  replaceState(next: SyncState): void {
    // Plugin-secrets sync mutates the snapshot object in place. If an
    // account switch replaced the state meanwhile, a stale snapshot must
    // not resurrect the old account's cursors/dirty/secrets state.
    if (next !== this.state && next.accountEmail && this.state.accountEmail && next.accountEmail !== this.state.accountEmail) return;
    this.state = next;
    this.persist();
  }

  /**
   * Bind state to the signed-in account. Switching accounts resets
   * cursors, dirty keys, held values, and secret-sync state, so one
   * account's settings/secrets never upload to another and its cursor
   * never skips the new account's rows. Legacy state with no account
   * adopts the current one.
   */
  private ensureAccount(): string | null {
    const account = this.deps.account()?.trim().toLowerCase() || null;
    if (!account) return null;
    if (!this.state.accountEmail) {
      this.state.accountEmail = account;
    } else if (this.state.accountEmail !== account) {
      const deviceId = this.state.deviceId;
      this.state = { ...emptySyncState(deviceId), accountEmail: account };
      this.local = null;
      this.baseline.clear();
      this.pluginBaseline.clear();
      this.persist();
    }
    return account;
  }

  localChanged(payload: LocalSettingsPayload): void {
    const account = this.ensureAccount();
    if (!account) return;
    // A payload from a stale renderer/account must not dirty this account.
    if (payload.accountEmail && payload.accountEmail.trim().toLowerCase() !== account) return;
    const previousLocal = this.local;
    this.local = payload;
    if (payload.held) this.state.held = { ...this.state.held, ...payload.held };
    // The first payload is a baseline. Boot writes must not mark every key dirty.
    if (payload.reason !== "edit" || !previousLocal) {
      this.rememberBaseline(payload);
      this.persist();
      return;
    }
    const now = this.deps.nowIso();
    // The renderer sends the full snapshot on every edit. Marking every
    // row dirty made all of this Mac's stale values win LWW over the
    // other Mac's newer edits. Only rows whose value actually changed
    // since the last payload are dirty. With no baseline yet (edit
    // before the sign-in snapshot), fall back to marking all.
    const haveBaseline = previousLocal !== null || this.baseline.size > 0;
    for (const row of payload.settings) {
      const id = keyId(row.scope, row.setting_key);
      const value = JSON.stringify(row.value ?? null);
      const changed = !haveBaseline || this.baseline.get(id) !== value;
      this.baseline.set(id, value);
      if (!changed) continue;
      this.state.keys[id] = { updatedAt: now, dirty: true };
      if (!this.state.touched.includes(row.setting_key)) this.state.touched.push(row.setting_key);
    }
    for (const row of payload.plugins) {
      const value = JSON.stringify({ enabled: row.enabled, settings: row.settings });
      const changed = !haveBaseline || this.pluginBaseline.get(row.plugin_id) !== value;
      this.pluginBaseline.set(row.plugin_id, value);
      if (!changed) continue;
      this.state.pluginKeys[row.plugin_id] = { updatedAt: now, dirty: true };
    }
    this.persist();
    if (this.running) this.rerunRequested = true;
    this.schedule(PUSH_DELAY_MS);
  }

  private rememberBaseline(payload: LocalSettingsPayload): void {
    for (const row of payload.settings) {
      this.baseline.set(keyId(row.scope, row.setting_key), JSON.stringify(row.value ?? null));
    }
    for (const row of payload.plugins) {
      this.pluginBaseline.set(row.plugin_id, JSON.stringify({ enabled: row.enabled, settings: row.settings }));
    }
  }

  async syncNow(): Promise<void> {
    if (!this.ensureAccount() || !this.deps.cloud.configured()) return;
    if (this.running) {
      this.rerunRequested = true;
      return;
    }
    this.running = true;
    try {
      await this.pullThenPush();
      this.backoff = 0;
      this.lastError = null;
    } catch (error) {
      this.lastError = "sync failed";
      const detail = error instanceof Error ? error.message : String(error);
      this.deps.log?.(`settings-sync pull/push failed: ${detail}`);
      const wait = BACKOFF_MS[Math.min(this.backoff, BACKOFF_MS.length - 1)];
      this.backoff += 1;
      this.schedule(wait);
    } finally {
      this.running = false;
      if (this.rerunRequested) {
        this.rerunRequested = false;
        this.schedule(PUSH_DELAY_MS);
      }
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deps.cloud.reset();
  }

  private persist(): void {
    writeState(this.deps.statePath, this.state);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, ms);
  }

  private async pullThenPush(): Promise<void> {
    const settingsCursor = this.state.firstSyncDone ? this.state.cursorSettings : "";
    const pluginsCursor = this.state.firstSyncDone ? this.state.cursorPlugins : "";
    const settingRows = (await this.deps.cloud.pullSettings(settingsCursor)).map(asSetting).filter((row): row is CloudSettingRow => Boolean(row));
    const pluginRows = (await this.deps.cloud.pullPlugins(pluginsCursor)).map(asPlugin).filter((row): row is CloudPluginRow => Boolean(row));
    // Cursors advance only after apply+push succeed below. Advancing in
    // memory first meant a concurrent persist (an edit landing mid-sync)
    // saved the new cursor even when the sync then failed, and the
    // pulled rows were never re-fetched.
    const nextCursorSettings = newestCursor(settingRows, this.state.cursorSettings);
    const nextCursorPlugins = newestCursor(pluginRows, this.state.cursorPlugins);

    const applySettings: CloudSettingRow[] = [];
    const pushSettings: CloudSettingRow[] = [];
    const localById = new Map((this.local?.settings ?? []).map((row) => [keyId(row.scope, row.setting_key), row]));

    for (const cloud of settingRows) {
      const id = keyId(cloud.scope, cloud.setting_key);
      const localState = this.state.keys[id] ?? null;
      const localRow = localById.get(id);
      if (!this.state.firstSyncDone) {
        applySettings.push(cloud);
        this.state.keys[id] = { updatedAt: cloud.updated_at, dirty: false };
        continue;
      }
      if (isListKey(cloud.setting_key) && localRow) {
        const merged = mergeListValues(localRow.value, cloud.value);
        applySettings.push({ ...cloud, value: merged, deleted: false });
        if (localState?.dirty) {
          pushSettings.push({
            ...cloud,
            value: merged,
            updated_at: localState.updatedAt,
            updated_by_device: this.state.deviceId,
            deleted: false,
          });
        }
        this.state.keys[id] = { updatedAt: localState?.updatedAt ?? cloud.updated_at, dirty: Boolean(localState?.dirty) };
        continue;
      }
      if (cloud.setting_key === "schedule.presets" && localRow) {
        const merged = mergeSchedulePresets(localRow.value, cloud.value);
        applySettings.push({ ...cloud, value: merged, deleted: false });
        if (localState?.dirty) {
          pushSettings.push({
            ...cloud,
            value: merged,
            updated_at: localState.updatedAt,
            updated_by_device: this.state.deviceId,
            deleted: false,
          });
        }
        continue;
      }
      const winner = lastWriteWins(
        localState ? { updatedAt: localState.updatedAt, device: this.state.deviceId, dirty: localState.dirty } : null,
        cloud,
      );
      if (winner === "cloud" || winner === "none") {
        applySettings.push(cloud);
        this.state.keys[id] = { updatedAt: cloud.updated_at, dirty: false };
      } else if (localRow && localRow.value != null) {
        pushSettings.push({
          scope: localRow.scope,
          setting_key: localRow.setting_key,
          value: localRow.value,
          updated_at: localState?.updatedAt ?? this.deps.nowIso(),
          updated_by_device: this.state.deviceId,
          deleted: false,
        });
      }
    }

    const cloudIds = new Set(settingRows.map((row) => keyId(row.scope, row.setting_key)));
    for (const row of this.local?.settings ?? []) {
      const id = keyId(row.scope, row.setting_key);
      const localState = this.state.keys[id];
      if (cloudIds.has(id)) continue;
      const firstUpload = !this.state.firstSyncDone && !looksUnset(row.setting_key, row.value);
      const newKey = !localState && !looksUnset(row.setting_key, row.value);
      if (!localState?.dirty && !firstUpload && !newKey) continue;
      if (!this.state.firstSyncDone && looksUnset(row.setting_key, row.value) && !this.state.touched.includes(row.setting_key)) continue;
      // A new device must not seed the account with its own untouched local values.
      if (!this.state.firstSyncDone && settingRows.length > 0 && !this.state.touched.includes(row.setting_key) && !localState?.dirty) continue;
      if (row.value == null) {
        pushSettings.push({
          scope: row.scope,
          setting_key: row.setting_key,
          value: {},
          updated_at: localState?.updatedAt ?? this.deps.nowIso(),
          updated_by_device: this.state.deviceId,
          deleted: true,
        });
        continue;
      }
      if (!settingFits(row.value)) continue;
      pushSettings.push({
        scope: row.scope,
        setting_key: row.setting_key,
        value: row.value,
        updated_at: localState?.updatedAt ?? this.deps.nowIso(),
        updated_by_device: this.state.deviceId,
        deleted: false,
      });
    }

    const applyPlugins: CloudPluginRow[] = [];
    const pushPlugins: CloudPluginRow[] = [];
    const localPlugins = new Map((this.local?.plugins ?? []).map((row) => [row.plugin_id, row]));
    for (const cloud of pluginRows) {
      const localState = this.state.pluginKeys[cloud.plugin_id] ?? null;
      const local = localPlugins.get(cloud.plugin_id);
      const localUnset = !local || !pluginLooksSet(local);
      const winner = lastWriteWins(
        localState ? { updatedAt: localState.updatedAt, device: this.state.deviceId, dirty: localState.dirty } : null,
        cloud,
      );
      if (!this.state.firstSyncDone || winner !== "local" || (localUnset && pluginLooksSet(cloud))) {
        applyPlugins.push(cloud);
        this.state.pluginKeys[cloud.plugin_id] = { updatedAt: cloud.updated_at, dirty: false };
      } else if (local) {
        pushPlugins.push({
          plugin_id: local.plugin_id,
          enabled: local.enabled,
          settings: local.settings,
          updated_at: localState?.updatedAt ?? this.deps.nowIso(),
          updated_by_device: this.state.deviceId,
        });
      }
    }
    for (const local of this.local?.plugins ?? []) {
      const localState = this.state.pluginKeys[local.plugin_id];
      const firstUpload = !this.state.firstSyncDone && pluginLooksSet(local);
      if (!localState?.dirty && !firstUpload) continue;
      if (pluginRows.some((row) => row.plugin_id === local.plugin_id)) continue;
      pushPlugins.push({
        plugin_id: local.plugin_id,
        enabled: local.enabled,
        settings: local.settings,
        updated_at: localState?.updatedAt ?? this.deps.nowIso(),
        updated_by_device: this.state.deviceId,
      });
    }

    if (applySettings.length > 0 || applyPlugins.length > 0) {
      this.deps.onRemote({ settings: applySettings, plugins: applyPlugins });
      // Remote values are the new baseline, so the next local edit does
      // not re-mark them dirty just for differing from the pre-pull copy.
      for (const row of applySettings) {
        this.baseline.set(keyId(row.scope, row.setting_key), JSON.stringify(row.value ?? null));
      }
      for (const row of applyPlugins) {
        this.pluginBaseline.set(row.plugin_id, JSON.stringify({ enabled: row.enabled, settings: row.settings }));
      }
    }

    const userId = await this.deps.cloud.userId();
    await this.deps.cloud.pushSettings(
      pushSettings.map((row) => ({
        user_id: userId,
        scope: row.scope,
        setting_key: row.setting_key,
        value: row.value,
        updated_at: row.updated_at,
        updated_by_device: row.updated_by_device ?? this.state.deviceId,
        deleted: row.deleted === true,
      })).filter((row) => row.deleted || settingFits(row.value)),
    );
    await this.deps.cloud.pushPlugins(
      pushPlugins.map((row) => ({
        user_id: userId,
        plugin_id: row.plugin_id,
        enabled: row.enabled,
        settings: row.settings,
        updated_at: row.updated_at,
        updated_by_device: row.updated_by_device ?? this.state.deviceId,
      })),
    );
    for (const row of pushSettings) {
      const id = keyId(row.scope, row.setting_key);
      // An edit that landed while this sync was in flight has a newer
      // updatedAt and stays dirty for the next push.
      if (!this.state.keys[id] || this.state.keys[id]?.updatedAt === row.updated_at) {
        this.state.keys[id] = { updatedAt: row.updated_at, dirty: false };
      } else if (this.state.keys[id]?.dirty) {
        this.rerunRequested = true;
      }
    }
    for (const row of pushPlugins) {
      if (!this.state.pluginKeys[row.plugin_id] || this.state.pluginKeys[row.plugin_id]?.updatedAt === row.updated_at) {
        this.state.pluginKeys[row.plugin_id] = { updatedAt: row.updated_at, dirty: false };
      } else if (this.state.pluginKeys[row.plugin_id]?.dirty) {
        this.rerunRequested = true;
      }
    }
    this.state.cursorSettings = nextCursorSettings;
    this.state.cursorPlugins = nextCursorPlugins;
    this.state.firstSyncDone = true;
    this.persist();
  }
}
