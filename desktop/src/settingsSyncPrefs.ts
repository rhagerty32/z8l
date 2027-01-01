/**
 * Mac preferences that do not already have a shared iOS canonical key.
 * Each row is one Supabase user_settings value.
 */

export type GenericPrefKind = "bool" | "number" | "string" | "json";

export type GenericPref = {
  local: string;
  setting: string;
  kind: GenericPrefKind;
  fallback: unknown;
};

export const GENERIC_PREFS: GenericPref[] = [
  { local: "z8l.sidebarOpen", setting: "mac.sidebar_open", kind: "bool", fallback: true },
  { local: "z8l.conversationListOpen", setting: "mac.conversation_list_open", kind: "bool", fallback: true },
  { local: "z8l.inspectorOpen", setting: "mac.inspector_open", kind: "bool", fallback: true },
  { local: "z8l.sidebarWidth", setting: "mac.sidebar_width", kind: "number", fallback: 216 },
  { local: "z8l.conversationListWidth", setting: "mac.conversation_list_width", kind: "number", fallback: 360 },
  { local: "z8l.inspectorWidth", setting: "mac.inspector_width", kind: "number", fallback: 220 },
  { local: "z8l.desktopNotificationsEnabled", setting: "mac.desktop_notifications", kind: "bool", fallback: true },
  { local: "z8l.dockUnreadBadge", setting: "mac.dock_unread_badge", kind: "bool", fallback: true },
  { local: "z8l.unreadAccent", setting: "mac.unread_accent", kind: "string", fallback: "blue" },
  { local: "z8l.outgoingAccent", setting: "mac.outgoing_accent", kind: "string", fallback: "z8l" },
  { local: "z8l.legacySentMailbox", setting: "mac.legacy_sent_mailbox", kind: "bool", fallback: false },
  { local: "z8l.threadRunStyle", setting: "mac.thread_run_style", kind: "string", fallback: "spine" },
  { local: "z8l.threadWidth", setting: "mac.thread_width", kind: "string", fallback: "comfortable" },
  { local: "z8l.threadAutoDigest", setting: "mac.thread_auto_digest", kind: "bool", fallback: true },
  { local: "z8l.inboxSortMode", setting: "mac.inbox_sort_mode", kind: "string", fallback: "z8l" },
  { local: "z8l.waitingDismissControl", setting: "mac.waiting_dismiss_control", kind: "string", fallback: "done" },
  { local: "z8l.threadSplitRatio", setting: "mac.thread_split_ratio", kind: "number", fallback: 0.5 },
  { local: "z8l.threadSplitCol1", setting: "mac.thread_split_col1", kind: "number", fallback: 1 / 3 },
  { local: "z8l.threadSplitRow", setting: "mac.thread_split_row", kind: "number", fallback: 0.5 },
  { local: "z8l.copyShortcutTarget", setting: "mac.copy_shortcut_target", kind: "string", fallback: "thread" },
  { local: "z8l.threadDoubleClick", setting: "mac.thread_double_click", kind: "string", fallback: "none" },
  { local: "z8l.threadMiddleClick", setting: "mac.thread_middle_click", kind: "string", fallback: "none" },
  { local: "z8l.collapsedLabelIds", setting: "mac.collapsed_label_ids", kind: "json", fallback: [] },
  { local: "z8l.rowQuickActions", setting: "mac.row_quick_actions", kind: "json", fallback: { left: "archive", right: "todo", side: "right", more: "end" } },
  {
    local: "z8l.threadRowLayout",
    setting: "mac.thread_row_layout",
    kind: "json",
    fallback: {
      layout: {
        top: ["unreadDot", "sender:name", "spacer", "time"],
        middle: ["subject:truncate", "preview:1", "labels:chips", "todoRing", "attachmentCount", "replyCount", "sentLast"],
        bottom: [],
        hidden: ["avatar", "pinned", "muted"],
      },
      preset: "classic",
      setAt: 0,
    },
  },
  { local: "z8l.layoutMode", setting: "mac.layout_mode", kind: "string", fallback: "horizontal" },
  { local: "z8l.layoutTrigger", setting: "mac.layout_trigger", kind: "string", fallback: "display" },
  { local: "z8l.layoutManualVertical", setting: "mac.layout_manual_vertical", kind: "bool", fallback: false },
  { local: "z8l.layoutWidthBreakpoint", setting: "mac.layout_width_breakpoint", kind: "number", fallback: 1200 },
  { local: "z8l.verticalSplitRatio", setting: "mac.vertical_split_ratio", kind: "number", fallback: 0.4 },
  { local: "z8l.backfill", setting: "mac.backfill", kind: "json", fallback: { mode: "threads", threads: 5000 } },
  { local: "z8l.glassOpacity", setting: "mac.glass_opacity", kind: "number", fallback: 80 },
  { local: "z8l.driveFolderMode", setting: "mac.drive_folder_mode", kind: "string", fallback: "always" },
  { local: "z8l.composerDuringPreview", setting: "mac.composer_during_preview", kind: "bool", fallback: true },
  { local: "z8l.crashReportsEnabled", setting: "mac.crash_reports", kind: "bool", fallback: false },
  { local: "z8l.usageStatsEnabled", setting: "mac.usage_stats", kind: "bool", fallback: false },
  { local: "z8l.telemetryConsentVersion", setting: "mac.telemetry_consent_version", kind: "number", fallback: 0 },
  { local: "z8l-traffic-lights", setting: "mac.traffic_lights", kind: "bool", fallback: false },
  { local: "z8l.labelHotkeys", setting: "mac.label_hotkeys", kind: "json", fallback: {} },
  { local: "z8l.pluginHeaderOrder", setting: "mac.plugin_header_order", kind: "json", fallback: [] },
  { local: "z8l-editor-settings", setting: "mac.editor_settings", kind: "json", fallback: { showBold: true, showUnderline: true, showItalic: true, showStrikethrough: true, showSize: true, defaultSize: "p" } },
  { local: "z8l-shortcuts.v2", setting: "mac.shortcuts", kind: "json", fallback: { version: 1, bindings: {}, labels: {} } },
  { local: "z8l-contact-overrides", setting: "mac.contact_overrides", kind: "json", fallback: {} },
  { local: "z8l-contact-notes", setting: "mac.contact_notes", kind: "json", fallback: {} },
  { local: "z8l.appIcon", setting: "mac.app_icon", kind: "string", fallback: "system" },
];

export const GENERIC_PREF_BY_LOCAL = new Map(GENERIC_PREFS.map((row) => [row.local, row]));
export const GENERIC_PREF_BY_SETTING = new Map(GENERIC_PREFS.map((row) => [row.setting, row]));

export const GENERIC_PREF_DEFAULTS: Record<string, unknown> = Object.fromEntries(
  GENERIC_PREFS.map((row) => [row.setting, row.fallback]),
);

function parseJson(raw: string | null | undefined): unknown {
  if (raw == null || raw === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function readBool(raw: string | null | undefined, fallback: boolean): boolean {
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  return fallback;
}

export function genericPrefValue(snapshot: Record<string, string | null | undefined>, pref: GenericPref): unknown {
  const raw = snapshot[pref.local];
  if (pref.kind === "bool") return readBool(raw, Boolean(pref.fallback));
  if (pref.kind === "number") {
    if (raw == null || raw === "") return pref.fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : pref.fallback;
  }
  if (pref.kind === "string") return typeof raw === "string" && raw !== "" ? raw : pref.fallback;
  const parsed = parseJson(raw);
  return parsed === undefined ? pref.fallback : parsed;
}

export function genericPrefWrite(pref: GenericPref, value: unknown): string {
  if (pref.kind === "bool") return value === true || value === "1" || value === "true" ? "1" : "0";
  if (pref.kind === "number") {
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? String(number) : String(pref.fallback);
  }
  if (pref.kind === "string") return typeof value === "string" && value !== "" ? value : String(pref.fallback);
  return JSON.stringify(value ?? pref.fallback);
}
