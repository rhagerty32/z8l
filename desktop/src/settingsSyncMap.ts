/**
 * Canonical setting keys ↔ Mac localStorage. Pure: no DOM, no IPC.
 * Session caches stay off this list. Every preference syncs.
 */
import {
  GENERIC_PREF_BY_SETTING,
  GENERIC_PREF_DEFAULTS,
  GENERIC_PREFS,
  genericPrefValue,
  genericPrefWrite,
} from "./settingsSyncPrefs.ts";
import {
  normalizeHubSpotPortalId,
  normalizeHubSpotUiDomainInput,
} from "../electron/hubspotLinks.ts";
import {
  parseGoHighLevelTrackedList,
  gohighlevelTrackedListToCanonical,
} from "./gohighlevelTracked.ts";
import { parseTrackedList, trackedListToCanonical } from "./hubspotTracked.ts";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type LocalSnapshot = Record<string, string | null | undefined>;

export type CanonicalRow = {
  scope: string;
  setting_key: string;
  value: unknown;
  updated_at?: string;
  updated_by_device?: string;
  deleted?: boolean;
};

export type ListValue = {
  items: { id: string; [key: string]: unknown }[];
  removed: { id: string; at: string }[];
};

export type SchedulePresetsValue = {
  custom: unknown[];
  default?: "tomorrow8" | "tonight" | "monday8";
};

export type PluginId = "grok" | "muse" | "hubspot" | "slack" | "linear" | "ticktick" | "gohighlevel";

export const PLUGIN_IDS: PluginId[] = ["grok", "muse", "hubspot", "slack", "linear", "ticktick", "gohighlevel"];

/** Caches and session state. These stay on the device. */
export const DEVICE_LOCAL_MAC_KEYS = [
  "z8l.mailSearchRecent",
  "z8l.commandPaletteRecent",
  "z8l.gmailDraftLinks.v1",
  "z8l.gmailLabels",
  "z8l.conversationLabels",
  "z8l.otpAutoArchiveHandled",
  "z8l.openThread",
  "z8l.replyDrafts.v1",
] as const;

export const SYNCED_MAC_KEYS = [
  "z8l-signatures",
  "z8l-slash-snippets",
  "z8l.mutedSenders",
  "z8l.mutedThreadIDs",
  "z8l.pinnedThreads",
  "z8l.teamEmails",
  "z8l.savedSearches",
  "z8l.schedulePresets",
  "z8l.mentionDropCc",
  "z8l.threadQuoteStyle",
  "z8l.modifiedSend",
  "z8l.otpAutoArchive",
  "z8l.waitingEnabled",
  "z8l.sendAsFrom",
  "z8l.threadDensity",
  "z8l.threadList",
  "z8l.messagePreviewLength",
  "z8l.avatarMarkFill",
  "z8l.sidebarLabelOrder",
  "z8l.sidebarMailboxOrder",
  "z8l.sidebarSectionOrder",
  "z8l.sidebarItems",
  "z8l.foldHiddenCategories",
  "z8l-theme",
  "z8l-color-theme",
  "z8l.reviewWindow",
  "z8l.appleIntelligence",
  "z8l.pinnedReactions",
  "z8l-locked-names",
  "z8l.driveFolder",
  "z8l.integrations",
  "z8l-hubspot",
  "z8l-hubspot-tracked",
  "z8l-linear",
  "z8l.gohighlevelLogOnSend",
  "z8l.gohighlevelHistoryEnabled",
  "z8l.gohighlevelTrackedContacts",
  ...GENERIC_PREFS.map((row) => row.local),
] as const;

const SYNCED = new Set<string>(SYNCED_MAC_KEYS);

/**
 * Local keys whose values are Gmail label ids: they belong to one account,
 * sync under that account's scope (like threads.pinned), and are stored
 * locally under `key:<email>`. Legacy global rows are still read (migration:
 * the first account to sync adopts them), but new writes are account-scoped.
 */
export const ACCOUNT_SCOPED_MAC_KEYS = [
  "z8l.sidebarLabelOrder",
  "z8l.collapsedLabelIds",
  "z8l.labelHotkeys",
] as const;

const ACCOUNT_SCOPED = new Set<string>(ACCOUNT_SCOPED_MAC_KEYS);
const ACCOUNT_SCOPED_SETTINGS = new Set(["sidebar.label_order", "mac.collapsed_label_ids", "mac.label_hotkeys"]);

export function isAccountScopedMacKey(key: string): boolean {
  return ACCOUNT_SCOPED.has(key);
}

export function isSyncedMacKey(key: string): boolean {
  if (SYNCED.has(key)) return true;
  const colon = key.lastIndexOf(":");
  return colon > 0 && ACCOUNT_SCOPED.has(key.slice(0, colon));
}

/** Local storage key for an account-scoped setting value. */
export function scopedMacKey(base: string, email: string): string {
  const account = email.trim().toLowerCase();
  return account ? `${base}:${account}` : base;
}

function rowAccountEmail(row: CanonicalRow, ctx: MapContext): string {
  if (row.scope.startsWith("account:")) return row.scope.slice("account:".length).trim().toLowerCase();
  return ctx.accountEmail.trim().toLowerCase();
}

export function accountScope(email: string): string {
  return `account:${email.trim().toLowerCase()}`;
}

export function rowId(scope: string, key: string): string {
  return `${scope}|${key}`;
}

function parseJson(raw: string | null | undefined): unknown {
  if (raw == null || raw === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readBool(snapshot: LocalSnapshot, key: string, fallback: boolean): boolean {
  const stored = snapshot[key];
  if (stored === "0" || stored === "false") return false;
  if (stored === "1" || stored === "true") return true;
  return fallback;
}

function writeBool(value: unknown, fallback: boolean): string {
  if (value === true || value === "1" || value === "true") return "1";
  if (value === false || value === "0" || value === "false") return "0";
  return fallback ? "1" : "0";
}

function lowerEmail(value: string): string {
  return value.trim().toLowerCase();
}

export const MAC_DEFAULTS: Record<string, unknown> = {
  "signatures.library": { version: 2, signatures: [], byAccount: {}, fallback: { newMessages: null, replies: null }, aboveQuote: true },
  "snippets.list": [],
  "muted.senders": { items: [], removed: [] },
  "muted.threads": { items: [], removed: [] },
  "threads.pinned": { items: [], removed: [] },
  "hubspot.tracked": { items: [], removed: [] },
  "gohighlevel.tracked": { items: [], removed: [] },
  "team.members": [],
  "search.saved": [],
  "schedule.presets": { custom: [] },
  "behavior.mention_drop_cc": true,
  "behavior.quoted_text": "chips",
  "behavior.modified_send": "review",
  "behavior.otp_auto_archive": true,
  "behavior.waiting_enabled": true,
  "behavior.default_reply_mode": "reply",
  "behavior.auto_quote_original": true,
  "display.density": "compact",
  "display.avatars": true,
  "display.preview_length": "medium",
  "display.avatar_fill": true,
  "display.thread_list": {},
  "sidebar.label_order": [],
  "sidebar.mailbox_order": [],
  "sidebar.section_order": [],
  "sidebar.items": {},
  "home.labels_on_home": false,
  "home.views": [],
  "appearance.theme_mode": "dark",
  "appearance.color_theme": { presetId: "z8l", windowGradient: false, windowGradientIntensity: 62, windowGradientAngle: 165, custom: {} },
  "review.groups": [],
  "ai.apple_intelligence": { enabled: true, draftedReplies: true, replySuggestions: true, summaries: true, dictation: true, dictationEngine: "enhanced" },
  "reactions.pinned": [],
  "contacts.locked_names": {},
  "drive.folder": null,
  ...GENERIC_PREF_DEFAULTS,
};

export function defaultForKey(settingKey: string): unknown {
  return MAC_DEFAULTS[settingKey] ?? null;
}

function mutedItems(ids: string[], extra?: Record<string, Record<string, unknown>>): ListValue {
  return {
    items: ids.map((id) => ({ id, ...(extra?.[id] ?? {}) })),
    removed: [],
  };
}

function listIds(value: unknown): string[] {
  const obj = asObject(value);
  const items = obj ? asArray(obj.items) : asArray(value);
  const out: string[] = [];
  for (const item of items) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
    else {
      const row = asObject(item);
      const id = asString(row?.id) || asString(row?.address);
      if (id) out.push(id);
    }
  }
  return out;
}

export function mergeListValues(local: unknown, remote: unknown): ListValue {
  const left = normalizeList(local);
  const right = normalizeList(remote);
  const removed = new Map<string, string>();
  for (const row of [...left.removed, ...right.removed]) {
    const prev = removed.get(row.id);
    if (!prev || row.at > prev) removed.set(row.id, row.at);
  }
  const items = new Map<string, { id: string; [key: string]: unknown }>();
  for (const item of [...left.items, ...right.items]) {
    const prev = items.get(item.id);
    items.set(item.id, prev ? preferFresherListItem(prev, item) : item);
  }
  const kept: { id: string; [key: string]: unknown }[] = [];
  for (const item of items.values()) {
    const tomb = removed.get(item.id);
    const addedAt = typeof item.mutedAt === "string" ? item.mutedAt : typeof item.pinnedAt === "string" ? item.pinnedAt : typeof item.addedAt === "string" ? item.addedAt : "";
    if (tomb && (!addedAt || tomb >= addedAt)) continue;
    kept.push(item);
  }
  return {
    items: kept,
    removed: [...removed.entries()].map(([id, at]) => ({ id, at })),
  };
}

function preferFresherListItem(
  prev: { id: string; [key: string]: unknown },
  next: { id: string; [key: string]: unknown },
): { id: string; [key: string]: unknown } {
  const prevAt = typeof prev.refreshedAt === "number" ? prev.refreshedAt : 0;
  const nextAt = typeof next.refreshedAt === "number" ? next.refreshedAt : 0;
  if (prevAt === 0 && nextAt === 0) return { ...prev, ...next };
  return nextAt >= prevAt ? { ...prev, ...next } : { ...next, ...prev };
}

function normalizeList(value: unknown): ListValue {
  const obj = asObject(value);
  const items: { id: string; [key: string]: unknown }[] = [];
  for (const item of obj ? asArray(obj.items) : asArray(value)) {
    if (typeof item === "string" && item.trim()) items.push({ id: item.trim() });
    else {
      const row = asObject(item);
      const id = asString(row?.id) || asString(row?.address);
      if (row && id) items.push({ ...row, id });
    }
  }
  const removed: { id: string; at: string }[] = [];
  for (const item of obj ? asArray(obj.removed) : []) {
    const row = asObject(item);
    const id = asString(row?.id);
    const at = asString(row?.at);
    if (id && at) removed.push({ id, at });
  }
  return { items, removed };
}

function scheduleDefault(value: unknown): SchedulePresetsValue["default"] | undefined {
  return value === "tomorrow8" || value === "tonight" || value === "monday8" ? value : undefined;
}

export function mergeSchedulePresets(local: unknown, remote: unknown): SchedulePresetsValue {
  const a = asObject(local) ?? {};
  const b = asObject(remote) ?? {};
  const custom = Array.isArray(a.custom) ? a.custom : Array.isArray(b.custom) ? b.custom : [];
  const out: SchedulePresetsValue = { custom };
  const def = scheduleDefault(a.default) ?? scheduleDefault(b.default);
  if (def) out.default = def;
  return out;
}

export type Clocked = { updatedAt: string; device: string; dirty: boolean };

export function lastWriteWins(local: Clocked | null, cloud: { updated_at: string; updated_by_device?: string } | null): "local" | "cloud" | "none" {
  if (!cloud && !local) return "none";
  if (!cloud) return local ? "local" : "none";
  if (!local) return "cloud";
  if (!local.dirty) return "cloud";
  if (local.updatedAt > cloud.updated_at) return "local";
  if (local.updatedAt < cloud.updated_at) return "cloud";
  return local.device >= (cloud.updated_by_device ?? "") ? "local" : "cloud";
}

export function isUnsetMacValue(settingKey: string, value: unknown, touched: boolean): boolean {
  if (touched) return false;
  const fallback = defaultForKey(settingKey);
  if (
    settingKey === "muted.senders" ||
    settingKey === "muted.threads" ||
    settingKey === "threads.pinned" ||
    settingKey === "hubspot.tracked" ||
    settingKey === "gohighlevel.tracked"
  ) {
    return listIds(value).length === 0 && normalizeList(value).removed.length === 0;
  }
  if (Array.isArray(fallback)) return Array.isArray(value) ? value.length === 0 : true;
  return JSON.stringify(value) === JSON.stringify(fallback);
}

function signaturesFromMac(snapshot: LocalSnapshot): unknown {
  const parsed = parseJson(snapshot["z8l-signatures"]);
  const obj = asObject(parsed);
  if (obj) return obj;
  return MAC_DEFAULTS["signatures.library"];
}

function snippetsFromMac(snapshot: LocalSnapshot, names: Record<string, string> = {}): unknown[] {
  return asArray(parseJson(snapshot["z8l-slash-snippets"]))
    .map((item) => asObject(item))
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item.id === "string" && typeof item.trigger === "string"))
    .map((item) => ({
      id: item.id,
      trigger: item.trigger,
      name: names[String(item.id)] ?? "",
      html: typeof item.html === "string" ? item.html : "",
    }));
}

function teamFromMac(snapshot: LocalSnapshot, names: Record<string, string> = {}): unknown[] {
  return asArray(parseJson(snapshot["z8l.teamEmails"]))
    .filter((item): item is string => typeof item === "string" && item.includes("@"))
    .map((email) => ({ email: lowerEmail(email), name: names[lowerEmail(email)] ?? "" }));
}

function reviewFromMac(snapshot: LocalSnapshot, email: string): { groups: unknown[]; settings: unknown } {
  const parsed = asObject(parseJson(snapshot["z8l.reviewWindow"])) ?? {};
  const account = email.trim().toLowerCase();
  const groups = asArray(parsed.groups).filter((item) => {
    const row = asObject(item);
    return row && (!account || asString(row.accountId).toLowerCase() === account || asString(row.accountId) === "local");
  });
  const settings = asArray(parsed.settings).find((item) => {
    const row = asObject(item);
    return row && (!account || asString(row.accountId).toLowerCase() === account || asString(row.accountId) === "local");
  }) ?? null;
  return { groups, settings };
}

export type MapContext = {
  accountEmail: string;
  snippetNames?: Record<string, string>;
  teamNames?: Record<string, string>;
  listRemoved?: Record<string, { id: string; at: string }[]>;
  held?: Record<string, unknown>;
};

export function macToCanonical(snapshot: LocalSnapshot, ctx: MapContext): CanonicalRow[] {
  const email = ctx.accountEmail.trim().toLowerCase();
  const scopeAccount = email ? accountScope(email) : "global";
  const senders = asArray(parseJson(snapshot["z8l.mutedSenders"])).filter((item): item is string => typeof item === "string").map(lowerEmail);
  const threads = asArray(parseJson(snapshot["z8l.mutedThreadIDs"])).filter((item): item is string => typeof item === "string");
  const threadList = asObject(parseJson(snapshot["z8l.threadList"])) ?? {};
  const review = reviewFromMac(snapshot, email);
  const rows: CanonicalRow[] = [
    { scope: "global", setting_key: "signatures.library", value: signaturesFromMac(snapshot) },
    { scope: "global", setting_key: "snippets.list", value: snippetsFromMac(snapshot, ctx.snippetNames) },
    {
      scope: "global",
      setting_key: "muted.senders",
      value: { ...mutedItems(senders), removed: ctx.listRemoved?.["muted.senders"] ?? [] },
    },
    {
      scope: "global",
      setting_key: "muted.threads",
      value: { ...mutedItems(threads), removed: ctx.listRemoved?.["muted.threads"] ?? [] },
    },
    { scope: "global", setting_key: "team.members", value: teamFromMac(snapshot, ctx.teamNames) },
    { scope: "global", setting_key: "search.saved", value: asArray(parseJson(snapshot["z8l.savedSearches"])) },
    {
      scope: "global",
      setting_key: "schedule.presets",
      value: mergeSchedulePresets({ custom: asArray(parseJson(snapshot["z8l.schedulePresets"])) }, ctx.held?.["schedule.presets"] ?? {}),
    },
    { scope: "global", setting_key: "behavior.mention_drop_cc", value: readBool(snapshot, "z8l.mentionDropCc", true) },
    { scope: "global", setting_key: "behavior.quoted_text", value: snapshot["z8l.threadQuoteStyle"] === "peek" || snapshot["z8l.threadQuoteStyle"] === "none" || snapshot["z8l.threadQuoteStyle"] === "chips" ? snapshot["z8l.threadQuoteStyle"] : snapshot["z8l.threadQuoteStyle"] === "toggle" ? "peek" : "chips" },
    { scope: "global", setting_key: "behavior.modified_send", value: snapshot["z8l.modifiedSend"] || "review" },
    { scope: "global", setting_key: "behavior.otp_auto_archive", value: readBool(snapshot, "z8l.otpAutoArchive", true) },
    { scope: "global", setting_key: "behavior.waiting_enabled", value: readBool(snapshot, "z8l.waitingEnabled", true) },
    { scope: "global", setting_key: "display.density", value: snapshot["z8l.threadDensity"] === "comfortable" ? "comfortable" : "compact" },
    { scope: "global", setting_key: "display.avatars", value: threadList.avatars !== false },
    { scope: "global", setting_key: "display.preview_length", value: snapshot["z8l.messagePreviewLength"] || "medium" },
    { scope: "global", setting_key: "display.avatar_fill", value: readBool(snapshot, "z8l.avatarMarkFill", true) },
    { scope: "global", setting_key: "display.thread_list", value: threadList },
    {
      scope: email ? scopeAccount : "global",
      setting_key: "sidebar.label_order",
      value: asArray(parseJson(snapshot["z8l.sidebarLabelOrder"])),
    },
    { scope: "global", setting_key: "sidebar.mailbox_order", value: asArray(parseJson(snapshot["z8l.sidebarMailboxOrder"])) },
    { scope: "global", setting_key: "sidebar.section_order", value: asArray(parseJson(snapshot["z8l.sidebarSectionOrder"])) },
    { scope: "global", setting_key: "sidebar.items", value: asObject(parseJson(snapshot["z8l.sidebarItems"])) ?? {} },
    { scope: "global", setting_key: "home.labels_on_home", value: readBool(snapshot, "z8l.foldHiddenCategories", false) },
    { scope: "global", setting_key: "appearance.theme_mode", value: snapshot["z8l-theme"] === "light" || snapshot["z8l-theme"] === "system" || snapshot["z8l-theme"] === "dark" ? snapshot["z8l-theme"] : "dark" },
    { scope: "global", setting_key: "appearance.color_theme", value: asObject(parseJson(snapshot["z8l-color-theme"])) ?? MAC_DEFAULTS["appearance.color_theme"] },
    { scope: "global", setting_key: "review.groups", value: review.groups },
    { scope: "global", setting_key: "ai.apple_intelligence", value: asObject(parseJson(snapshot["z8l.appleIntelligence"])) ?? MAC_DEFAULTS["ai.apple_intelligence"] },
    { scope: "global", setting_key: "reactions.pinned", value: asArray(parseJson(snapshot["z8l.pinnedReactions"])) },
    { scope: "global", setting_key: "contacts.locked_names", value: asObject(parseJson(snapshot["z8l-locked-names"])) ?? {} },
    { scope: "global", setting_key: "drive.folder", value: parseJson(snapshot["z8l.driveFolder"]) ?? null },
    {
      scope: "global",
      setting_key: "hubspot.tracked",
      value: trackedListToCanonical(parseTrackedList(snapshot["z8l-hubspot-tracked"] ?? null)),
    },
    {
      scope: "global",
      setting_key: "gohighlevel.tracked",
      value: gohighlevelTrackedListToCanonical(parseGoHighLevelTrackedList(snapshot["z8l.gohighlevelTrackedContacts"] ?? null)),
    },
  ];
  if (email) {
    const from = snapshot["z8l.sendAsFrom"]?.trim().toLowerCase();
    if (from && from.includes("@")) rows.push({ scope: scopeAccount, setting_key: "compose.default_from", value: from });
    if (review.settings) rows.push({ scope: scopeAccount, setting_key: "review.settings", value: review.settings });
    const pinnedByAccount = asObject(parseJson(snapshot["z8l.pinnedThreads"])) ?? {};
    const pinnedList = pinnedByAccount[email];
    if (pinnedList) rows.push({ scope: scopeAccount, setting_key: "threads.pinned", value: normalizeList(pinnedList) });
  }
  for (const key of ["behavior.default_reply_mode", "behavior.auto_quote_original", "home.views"] as const) {
    if (ctx.held && key in ctx.held) rows.push({ scope: "global", setting_key: key, value: ctx.held[key] });
  }
  for (const pref of GENERIC_PREFS) {
    rows.push({
      scope: email && ACCOUNT_SCOPED_SETTINGS.has(pref.setting) ? scopeAccount : "global",
      setting_key: pref.setting,
      value: genericPrefValue(snapshot, pref),
    });
  }
  return rows;
}

export type MacWrite = { key: string; value: string | null };

export function canonicalToMac(row: CanonicalRow, snapshot: LocalSnapshot, ctx: MapContext): { writes: MacWrite[]; held?: unknown } {
  if (row.deleted) return canonicalToMac({ ...row, deleted: false, value: defaultForKey(row.setting_key) }, snapshot, ctx);
  const key = row.setting_key;
  const value = row.value;
  if (key === "signatures.library") return { writes: [{ key: "z8l-signatures", value: JSON.stringify(value ?? MAC_DEFAULTS[key]) }] };
  if (key === "snippets.list") {
    const snippets = asArray(value).map((item) => {
      const rowItem = asObject(item) ?? {};
      return { id: asString(rowItem.id), trigger: asString(rowItem.trigger), html: asString(rowItem.html) };
    }).filter((item) => item.id && item.trigger);
    return { writes: [{ key: "z8l-slash-snippets", value: JSON.stringify(snippets) }] };
  }
  if (key === "muted.senders") {
    const ids = mergeListValues(value, { items: [], removed: [] }).items.map((item) => lowerEmail(item.id));
    return { writes: [{ key: "z8l.mutedSenders", value: JSON.stringify(ids) }] };
  }
  if (key === "muted.threads") {
    const ids = mergeListValues(value, { items: [], removed: [] }).items.map((item) => item.id);
    return { writes: [{ key: "z8l.mutedThreadIDs", value: JSON.stringify(ids) }] };
  }
  if (key === "threads.pinned") {
    const scopeEmail = row.scope.startsWith("account:") ? row.scope.slice("account:".length).trim().toLowerCase() : ctx.accountEmail.trim().toLowerCase();
    if (!scopeEmail) return { writes: [] };
    const byAccount = asObject(parseJson(snapshot["z8l.pinnedThreads"])) ?? {};
    const merged = mergeListValues(byAccount[scopeEmail] ?? { items: [], removed: [] }, value);
    return { writes: [{ key: "z8l.pinnedThreads", value: JSON.stringify({ ...byAccount, [scopeEmail]: merged }) }] };
  }
  if (key === "team.members") {
    const emails = asArray(value)
      .map((item) => (typeof item === "string" ? item : asString(asObject(item)?.email)))
      .filter((email) => email.includes("@"))
      .map(lowerEmail);
    return { writes: [{ key: "z8l.teamEmails", value: JSON.stringify(emails) }] };
  }
  if (key === "search.saved") return { writes: [{ key: "z8l.savedSearches", value: JSON.stringify(asArray(value)) }] };
  if (key === "schedule.presets") {
    const merged = mergeSchedulePresets(value, { custom: asArray(parseJson(snapshot["z8l.schedulePresets"])) });
    return { writes: [{ key: "z8l.schedulePresets", value: JSON.stringify(merged.custom) }], held: merged };
  }
  if (key === "behavior.mention_drop_cc") return { writes: [{ key: "z8l.mentionDropCc", value: writeBool(value, true) }] };
  if (key === "behavior.quoted_text") {
    const style = value === "peek" || value === "none" || value === "chips" ? value : "chips";
    return { writes: [{ key: "z8l.threadQuoteStyle", value: style }] };
  }
  if (key === "behavior.modified_send") return { writes: [{ key: "z8l.modifiedSend", value: asString(value) || "review" }] };
  if (key === "behavior.otp_auto_archive") return { writes: [{ key: "z8l.otpAutoArchive", value: writeBool(value, true) }] };
  if (key === "behavior.waiting_enabled") return { writes: [{ key: "z8l.waitingEnabled", value: writeBool(value, true) }] };
  if (key === "behavior.default_reply_mode" || key === "behavior.auto_quote_original" || key === "home.views") return { writes: [], held: value };
  if (key === "compose.default_from") {
    const email = asString(value).trim().toLowerCase();
    return { writes: [{ key: "z8l.sendAsFrom", value: email.includes("@") ? email : null }] };
  }
  if (key === "display.density") return { writes: [{ key: "z8l.threadDensity", value: value === "comfortable" ? "comfortable" : "compact" }] };
  if (key === "display.avatars") {
    const current = asObject(parseJson(snapshot["z8l.threadList"])) ?? {};
    return { writes: [{ key: "z8l.threadList", value: JSON.stringify({ ...current, avatars: value !== false }) }] };
  }
  if (key === "display.preview_length") {
    const allowed = ["small", "medium", "large", "unlimited"];
    return { writes: [{ key: "z8l.messagePreviewLength", value: allowed.includes(asString(value)) ? asString(value) : "medium" }] };
  }
  if (key === "display.avatar_fill") return { writes: [{ key: "z8l.avatarMarkFill", value: writeBool(value, true) }] };
  if (key === "display.thread_list") {
    const current = asObject(parseJson(snapshot["z8l.threadList"])) ?? {};
    const next = asObject(value) ?? {};
    return { writes: [{ key: "z8l.threadList", value: JSON.stringify({ ...current, ...next, avatars: next.avatars ?? current.avatars ?? true }) }] };
  }
  if (key === "sidebar.label_order") {
    return {
      writes: [
        {
          key: scopedMacKey("z8l.sidebarLabelOrder", rowAccountEmail(row, ctx)),
          value: JSON.stringify(asArray(value)),
        },
      ],
    };
  }
  if (key === "sidebar.mailbox_order") return { writes: [{ key: "z8l.sidebarMailboxOrder", value: JSON.stringify(asArray(value)) }] };
  if (key === "sidebar.section_order") return { writes: [{ key: "z8l.sidebarSectionOrder", value: JSON.stringify(asArray(value)) }] };
  if (key === "sidebar.items") return { writes: [{ key: "z8l.sidebarItems", value: JSON.stringify(asObject(value) ?? {}) }] };
  if (key === "home.labels_on_home") return { writes: [{ key: "z8l.foldHiddenCategories", value: writeBool(value, false) }] };
  if (key === "appearance.theme_mode") {
    const mode = value === "light" || value === "system" || value === "dark" ? value : "dark";
    return { writes: [{ key: "z8l-theme", value: mode }] };
  }
  if (key === "appearance.color_theme") return { writes: [{ key: "z8l-color-theme", value: JSON.stringify(value ?? MAC_DEFAULTS[key]) }] };
  if (key === "review.groups" || key === "review.settings") {
    const current = asObject(parseJson(snapshot["z8l.reviewWindow"])) ?? { groups: [], settings: [], sends: [], composer: {} };
    const email = ctx.accountEmail.trim().toLowerCase();
    if (key === "review.groups") {
      const others = asArray(current.groups).filter((item) => asString(asObject(item)?.accountId).toLowerCase() !== email);
      return { writes: [{ key: "z8l.reviewWindow", value: JSON.stringify({ ...current, groups: [...others, ...asArray(value)], sends: current.sends ?? [], composer: current.composer ?? {} }) }] };
    }
    const others = asArray(current.settings).filter((item) => asString(asObject(item)?.accountId).toLowerCase() !== email);
    const next = asObject(value);
    return { writes: [{ key: "z8l.reviewWindow", value: JSON.stringify({ ...current, settings: next ? [...others, next] : others, sends: current.sends ?? [], composer: current.composer ?? {} }) }] };
  }
  if (key === "ai.apple_intelligence") return { writes: [{ key: "z8l.appleIntelligence", value: JSON.stringify(value ?? MAC_DEFAULTS[key]) }] };
  if (key === "reactions.pinned") return { writes: [{ key: "z8l.pinnedReactions", value: JSON.stringify(asArray(value)) }] };
  if (key === "contacts.locked_names") return { writes: [{ key: "z8l-locked-names", value: JSON.stringify(asObject(value) ?? {}) }] };
  if (key === "drive.folder") return { writes: [{ key: "z8l.driveFolder", value: JSON.stringify(value ?? null) }] };
  if (key === "hubspot.tracked") {
    const merged = mergeListValues(trackedListToCanonical(parseTrackedList(snapshot["z8l-hubspot-tracked"] ?? null)), value);
    return { writes: [{ key: "z8l-hubspot-tracked", value: JSON.stringify(merged) }] };
  }
  if (key === "gohighlevel.tracked") {
    const merged = mergeListValues(gohighlevelTrackedListToCanonical(parseGoHighLevelTrackedList(snapshot["z8l.gohighlevelTrackedContacts"] ?? null)), value);
    return { writes: [{ key: "z8l.gohighlevelTrackedContacts", value: JSON.stringify(merged) }] };
  }
  const generic = GENERIC_PREF_BY_SETTING.get(key);
  if (generic) {
    const local = ACCOUNT_SCOPED_SETTINGS.has(key)
      ? scopedMacKey(generic.local, rowAccountEmail(row, ctx))
      : generic.local;
    return { writes: [{ key: local, value: genericPrefWrite(generic, value) }] };
  }
  return { writes: [] };
}

export type PluginExtras = {
  grokEnabled?: boolean;
  grokPostUrl?: string;
  museEnabled?: boolean;
  museWatchUrl?: string;
  museJobsUrl?: string;
  museAckUrl?: string;
  hubspotBcc?: string;
  hubspotTracking?: boolean;
  slackWorkspace?: string;
  slackUser?: string;
  linearTeamId?: string;
  ghlLogOnSend?: boolean;
  ghlLocationId?: string;
  enabled?: Partial<Record<PluginId, boolean>>;
};

export type PluginConfigRow = {
  plugin_id: PluginId;
  enabled: boolean;
  settings: Record<string, unknown>;
};

export function macPluginsToCanonical(snapshot: LocalSnapshot, extras: PluginExtras = {}): PluginConfigRow[] {
  const integrations = asObject(parseJson(snapshot["z8l.integrations"])) ?? {};
  const grok = asObject(integrations.grokBot) ?? {};
  const muse = asObject(integrations.muse) ?? {};
  const hubspot = asObject(parseJson(snapshot["z8l-hubspot"])) ?? {};
  const linear = asObject(parseJson(snapshot["z8l-linear"])) ?? {};
  const grokEnabled = extras.grokEnabled ?? grok.enabled === true;
  const museEnabled = extras.museEnabled ?? muse.enabled === true;
  return [
    {
      plugin_id: "grok",
      enabled: extras.enabled?.grok ?? grokEnabled,
      settings: {
        bots: [{ id: "default", name: "Grok", postUrl: extras.grokPostUrl ?? asString(grok.postUrl) }],
        activeBotId: "default",
        includeThread: true,
        includeAttachments: false,
        inThreads: true,
        inComposer: true,
        draftAssist: false,
      },
    },
    {
      plugin_id: "muse",
      enabled: extras.enabled?.muse ?? museEnabled,
      settings: {
        watchUrl: extras.museWatchUrl ?? asString(muse.watchUrl),
        jobsUrl: extras.museJobsUrl ?? asString(muse.jobsUrl),
        ackUrl: extras.museAckUrl ?? asString(muse.ackUrl),
        handoff: museEnabled,
        fromActions: false,
        travelCards: false,
        receiptCards: false,
        accountScope: "all",
      },
    },
    {
      plugin_id: "hubspot",
      enabled: extras.enabled?.hubspot ?? false,
      settings: {
        bccAddress: extras.hubspotBcc ?? asString(hubspot.bccAddress),
        trackingEnabled: extras.hubspotTracking ?? hubspot.trackingEnabled !== false,
        historyEnabled: hubspot.historyEnabled === true,
        // Link overrides are not secrets (the portal id is in every
        // HubSpot URL), so they sync like the other prefs. The token
        // stays in the secret store and never rides this row.
        portalId: normalizeHubSpotPortalId(hubspot.portalId)?.toString() ?? "",
        uiDomain: normalizeHubSpotUiDomainInput(hubspot.uiDomain),
        card: true,
        autoLog: false,
      },
    },
    {
      plugin_id: "slack",
      enabled: extras.enabled?.slack ?? false,
      settings: {
        forward: false,
        channel: "",
        channelId: "",
        attachments: true,
        badge: true,
        workspace: extras.slackWorkspace ?? "",
        user: extras.slackUser ?? "",
      },
    },
    {
      plugin_id: "linear",
      enabled: extras.enabled?.linear ?? false,
      settings: {
        defaultTeamId: extras.linearTeamId ?? asString(linear.defaultTeamId),
        create: true,
        team: "",
        teamId: extras.linearTeamId ?? asString(linear.defaultTeamId),
        org: "",
        chips: true,
        notify: false,
      },
    },
    {
      plugin_id: "ticktick",
      enabled: extras.enabled?.ticktick ?? false,
      settings: { send: true, list: "", listId: "", due: "", complete: false },
    },
    {
      plugin_id: "gohighlevel",
      enabled: extras.enabled?.gohighlevel ?? false,
      settings: {
        locationId: extras.ghlLocationId ?? "",
        logOnSend: extras.ghlLogOnSend ?? snapshot["z8l.gohighlevelLogOnSend"] === "1",
        historyEnabled: snapshot["z8l.gohighlevelHistoryEnabled"] === "1",
        leadLookup: true,
        pipelineBadge: true,
        autoLog: extras.ghlLogOnSend ?? snapshot["z8l.gohighlevelLogOnSend"] === "1",
      },
    },
  ];
}

export function canonicalPluginToMac(row: PluginConfigRow, snapshot: LocalSnapshot): MacWrite[] {
  const settings = row.settings ?? {};
  if (row.plugin_id === "grok") {
    const integrations = asObject(parseJson(snapshot["z8l.integrations"])) ?? {};
    const grok = asObject(integrations.grokBot) ?? {};
    const bots = asArray(settings.bots);
    const first = asObject(bots[0]) ?? {};
    const postUrl = asString(first.postUrl) || asString(settings.postUrl) || asString(grok.postUrl);
    return [{
      key: "z8l.integrations",
      value: JSON.stringify({
        ...integrations,
        grokBot: { ...grok, enabled: row.enabled, postUrl, key: "" },
        muse: integrations.muse ?? { enabled: false, watchUrl: "", jobsUrl: "", ackUrl: "", key: "" },
      }),
    }];
  }
  if (row.plugin_id === "muse") {
    const integrations = asObject(parseJson(snapshot["z8l.integrations"])) ?? {};
    const muse = asObject(integrations.muse) ?? {};
    return [{
      key: "z8l.integrations",
      value: JSON.stringify({
        ...integrations,
        grokBot: integrations.grokBot ?? { enabled: false, postUrl: "", key: "" },
        muse: {
          ...muse,
          enabled: row.enabled,
          watchUrl: asString(settings.watchUrl) || asString(muse.watchUrl),
          jobsUrl: asString(settings.jobsUrl) || asString(muse.jobsUrl),
          ackUrl: asString(settings.ackUrl) || asString(muse.ackUrl),
          key: "",
        },
      }),
    }];
  }
  if (row.plugin_id === "hubspot") {
    // BCC tracking and CRM history/search are independent toggles. A row from
    // an older client may not carry historyEnabled (or the link overrides);
    // keep the local values then instead of silently turning the HubSpot
    // Emails page off or dropping a manual portal.
    const local = asObject(parseJson(snapshot["z8l-hubspot"])) ?? {};
    return [{
      key: "z8l-hubspot",
      value: JSON.stringify({
        bccAddress: asString(settings.bccAddress),
        trackingEnabled: settings.trackingEnabled !== false,
        historyEnabled:
          typeof settings.historyEnabled === "boolean"
            ? settings.historyEnabled
            : local.historyEnabled === true,
        portalId:
          typeof settings.portalId === "string" || typeof settings.portalId === "number"
            ? (normalizeHubSpotPortalId(settings.portalId)?.toString() ?? "")
            : (normalizeHubSpotPortalId(local.portalId)?.toString() ?? ""),
        uiDomain:
          typeof settings.uiDomain === "string"
            ? normalizeHubSpotUiDomainInput(settings.uiDomain)
            : normalizeHubSpotUiDomainInput(local.uiDomain),
      }),
    }];
  }
  if (row.plugin_id === "linear") {
    return [{ key: "z8l-linear", value: JSON.stringify({ defaultTeamId: asString(settings.defaultTeamId) || asString(settings.teamId) }) }];
  }
  if (row.plugin_id === "gohighlevel") {
    const writes: MacWrite[] = [
      { key: "z8l.gohighlevelLogOnSend", value: settings.logOnSend === true || settings.autoLog === true ? "1" : "0" },
    ];
    // Older rows predate the history opt-in; only apply it when present so
    // a legacy row can't silently turn CRM history off.
    if (typeof settings.historyEnabled === "boolean") {
      writes.push({ key: "z8l.gohighlevelHistoryEnabled", value: settings.historyEnabled ? "1" : "0" });
    }
    return writes;
  }
  return [];
}

export function macPluginSecret(plugin: PluginId, secretName: string, raw: string): { plugin_id: PluginId; secret_name: string; secret: string } | null {
  const secret = raw.trim();
  if (!secret) return null;
  if (plugin === "grok") return { plugin_id: "grok", secret_name: secretName || "default", secret };
  if (plugin === "gohighlevel") {
    try {
      const parsed = asObject(JSON.parse(secret));
      const token = asString(parsed?.token);
      if (!token) return { plugin_id: plugin, secret_name: "", secret };
      return {
        plugin_id: plugin,
        secret_name: "",
        secret: JSON.stringify({ token, locationId: asString(parsed?.locationId) }),
      };
    } catch {
      return { plugin_id: plugin, secret_name: "", secret };
    }
  }
  return { plugin_id: plugin, secret_name: "", secret };
}

export function keysForMacLocalKey(localKey: string): string[] {
  const map: Record<string, string[]> = {
    "z8l-signatures": ["signatures.library"],
    "z8l-slash-snippets": ["snippets.list"],
    "z8l.mutedSenders": ["muted.senders"],
    "z8l.mutedThreadIDs": ["muted.threads"],
    "z8l.pinnedThreads": ["threads.pinned"],
    "z8l.teamEmails": ["team.members"],
    "z8l.savedSearches": ["search.saved"],
    "z8l.schedulePresets": ["schedule.presets"],
    "z8l.mentionDropCc": ["behavior.mention_drop_cc"],
    "z8l.threadQuoteStyle": ["behavior.quoted_text"],
    "z8l.modifiedSend": ["behavior.modified_send"],
    "z8l.otpAutoArchive": ["behavior.otp_auto_archive"],
    "z8l.waitingEnabled": ["behavior.waiting_enabled"],
    "z8l.sendAsFrom": ["compose.default_from"],
    "z8l.threadDensity": ["display.density"],
    "z8l.threadList": ["display.avatars", "display.thread_list"],
    "z8l.messagePreviewLength": ["display.preview_length"],
    "z8l.avatarMarkFill": ["display.avatar_fill"],
    "z8l.sidebarLabelOrder": ["sidebar.label_order"],
    "z8l.sidebarMailboxOrder": ["sidebar.mailbox_order"],
    "z8l.sidebarSectionOrder": ["sidebar.section_order"],
    "z8l.sidebarItems": ["sidebar.items"],
    "z8l.foldHiddenCategories": ["home.labels_on_home"],
    "z8l-theme": ["appearance.theme_mode"],
    "z8l-color-theme": ["appearance.color_theme"],
    "z8l.reviewWindow": ["review.settings", "review.groups"],
    "z8l.appleIntelligence": ["ai.apple_intelligence"],
    "z8l.pinnedReactions": ["reactions.pinned"],
    "z8l-locked-names": ["contacts.locked_names"],
    "z8l.driveFolder": ["drive.folder"],
    "z8l-hubspot-tracked": ["hubspot.tracked"],
    "z8l.gohighlevelTrackedContacts": ["gohighlevel.tracked"],
  };
  if (map[localKey]) return map[localKey];
  const colon = localKey.lastIndexOf(":");
  if (colon > 0 && ACCOUNT_SCOPED.has(localKey.slice(0, colon))) {
    return keysForMacLocalKey(localKey.slice(0, colon));
  }
  const generic = GENERIC_PREFS.find((row) => row.local === localKey);
  return generic ? [generic.setting] : [];
}
