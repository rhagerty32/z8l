/** Canonical conflict, list merge, and plugin row helpers for the main-process sync engine. */

export type CloudSettingRow = {
  user_id?: string;
  scope: string;
  setting_key: string;
  value: unknown;
  updated_at: string;
  updated_by_device?: string;
  deleted?: boolean;
  server_updated_at?: string;
};

export type CloudPluginRow = {
  user_id?: string;
  plugin_id: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  has_secret?: boolean;
  secret_updated_at?: string | null;
  updated_at: string;
  updated_by_device?: string;
  server_updated_at?: string;
};

export type LocalKeyState = { updatedAt: string; dirty: boolean };

export type SyncState = {
  deviceId: string;
  /** Account this state belongs to. A different account resets it. */
  accountEmail?: string;
  cursorSettings: string;
  cursorPlugins: string;
  keys: Record<string, LocalKeyState>;
  pluginKeys: Record<string, LocalKeyState>;
  touched: string[];
  firstSyncDone: boolean;
  held: Record<string, unknown>;
  cursorSecrets: string;
  keyFingerprint: string | null;
  keyVersion: number;
  secretSeen: Record<string, string>;
  pendingSecrets: string[];
};

export function emptySyncState(deviceId: string): SyncState {
  return {
    deviceId,
    cursorSettings: "",
    cursorPlugins: "",
    keys: {},
    pluginKeys: {},
    touched: [],
    firstSyncDone: false,
    held: {},
    cursorSecrets: "",
    keyFingerprint: null,
    keyVersion: 1,
    secretSeen: {},
    pendingSecrets: [],
  };
}

export function keyId(scope: string, settingKey: string): string {
  return `${scope}|${settingKey}`;
}

export function lastWriteWins(
  local: { updatedAt: string; device: string; dirty: boolean } | null,
  cloud: { updated_at: string; updated_by_device?: string } | null,
): "local" | "cloud" | "none" {
  if (!cloud && !local) return "none";
  if (!cloud) return local ? "local" : "none";
  if (!local) return "cloud";
  if (!local.dirty) return "cloud";
  if (local.updatedAt > cloud.updated_at) return "local";
  if (local.updatedAt < cloud.updated_at) return "cloud";
  return local.device >= (cloud.updated_by_device ?? "") ? "local" : "cloud";
}

type ListItem = { id: string; [key: string]: unknown };
type ListValue = { items: ListItem[]; removed: { id: string; at: string }[] };

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function normalizeList(value: unknown): ListValue {
  const obj = asObject(value);
  const items: ListItem[] = [];
  const rawItems = obj && Array.isArray(obj.items) ? obj.items : Array.isArray(value) ? value : [];
  for (const item of rawItems) {
    if (typeof item === "string" && item.trim()) items.push({ id: item.trim() });
    else {
      const row = asObject(item);
      const id = typeof row?.id === "string" ? row.id : typeof row?.address === "string" ? row.address : "";
      if (row && id) items.push({ ...row, id });
    }
  }
  const removed: { id: string; at: string }[] = [];
  const rawRemoved = obj && Array.isArray(obj.removed) ? obj.removed : [];
  for (const item of rawRemoved) {
    const row = asObject(item);
    if (typeof row?.id === "string" && typeof row.at === "string") removed.push({ id: row.id, at: row.at });
  }
  return { items, removed };
}

export function mergeListValues(local: unknown, remote: unknown): ListValue {
  const left = normalizeList(local);
  const right = normalizeList(remote);
  const removed = new Map<string, string>();
  for (const row of [...left.removed, ...right.removed]) {
    const prev = removed.get(row.id);
    if (!prev || row.at > prev) removed.set(row.id, row.at);
  }
  const items = new Map<string, ListItem>();
  for (const item of [...left.items, ...right.items]) {
    const prev = items.get(item.id);
    items.set(item.id, prev ? preferFresherListItem(prev, item) : item);
  }
  const kept: ListItem[] = [];
  for (const item of items.values()) {
    const tomb = removed.get(item.id);
    const addedAt = typeof item.mutedAt === "string" ? item.mutedAt : typeof item.pinnedAt === "string" ? item.pinnedAt : typeof item.addedAt === "string" ? item.addedAt : "";
    if (tomb && (!addedAt || tomb >= addedAt)) continue;
    kept.push(item);
  }
  return { items: kept, removed: [...removed.entries()].map(([id, at]) => ({ id, at })) };
}

function preferFresherListItem(prev: ListItem, next: ListItem): ListItem {
  const prevAt = typeof prev.refreshedAt === "number" ? prev.refreshedAt : 0;
  const nextAt = typeof next.refreshedAt === "number" ? next.refreshedAt : 0;
  if (prevAt === 0 && nextAt === 0) return { ...prev, ...next };
  return nextAt >= prevAt ? { ...prev, ...next } : { ...next, ...prev };
}

export function mergeSchedulePresets(local: unknown, remote: unknown): { custom: unknown[]; default?: string } {
  const a = asObject(local) ?? {};
  const b = asObject(remote) ?? {};
  const localCustom = Array.isArray(a.custom) ? a.custom : [];
  const remoteCustom = Array.isArray(b.custom) ? b.custom : [];
  // Union, never let an empty local array wipe the other device's presets.
  const seen = new Set<string>();
  const custom: unknown[] = [];
  for (const item of [...localCustom, ...remoteCustom]) {
    const obj = asObject(item);
    const key = typeof obj?.id === "string" ? `id:${obj.id}` : typeof obj?.name === "string" ? `name:${obj.name}` : JSON.stringify(item);
    if (seen.has(key)) continue;
    seen.add(key);
    custom.push(item);
  }
  const def = a.default ?? b.default;
  return typeof def === "string" ? { custom, default: def } : { custom };
}

export function isListKey(settingKey: string): boolean {
  return (
    settingKey === "muted.senders" ||
    settingKey === "muted.threads" ||
    settingKey === "threads.pinned" ||
    settingKey === "hubspot.tracked" ||
    settingKey === "gohighlevel.tracked"
  );
}

export function newestCursor(rows: { server_updated_at?: string }[], current: string): string {
  let next = current;
  for (const row of rows) {
    if (row.server_updated_at && row.server_updated_at > next) next = row.server_updated_at;
  }
  return next;
}
