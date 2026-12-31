import type { AppUpdateStatus } from "./desktopApi";
/** True when Z8L_UI_PREVIEW=1 — login-free shell for nightly UI polish. */
export type ReviewPreviewMode = "off" | "compose" | "bar" | "banner" | "scheduled" | "settings" | "confirm" | "detail";

export function reviewPreview(): ReviewPreviewMode {
  if (!UI_PREVIEW || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("review") ?? "").trim().toLowerCase();
  if (raw === "compose" || raw === "bar" || raw === "banner" || raw === "scheduled" || raw === "settings" || raw === "confirm" || raw === "detail") {
    return raw;
  }
  return "off";
}

/**
 * Build-time switch. `vite.config.ts` bakes `Z8L_UI_PREVIEW` into the bundle as a literal, so
 * a normal build folds this to `false` and drops every fixture below. Build with
 * `Z8L_UI_PREVIEW=1` (or run `npm run preview:ui`) to keep them.
 */
const UI_PREVIEW = import.meta.env.Z8L_UI_PREVIEW === true;

export function isUiPreviewEnv(): boolean {
  return UI_PREVIEW;
}

export type ListStatePreview = "off" | "loading" | "error";

/**
 * Force the mailbox list into a sync state in UI preview.
 * `?list=loading` shows row skeletons. `?list=error` shows the refresh failure.
 */
export type SyncPreviewMode = "off" | "stale" | "offline" | "error";

/**
 * Force the inbox pulse into a sync-health state in UI preview.
 * `?sync=stale` healthy but long-unsynced, `?sync=offline` / `?sync=error`
 * failed with mail from 12 minutes ago, so the stale segment and Retry show.
 */
export function syncPreview(): SyncPreviewMode {
  if (!UI_PREVIEW || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("sync") ?? "").trim().toLowerCase();
  if (raw === "stale" || raw === "offline" || raw === "error") return raw;
  return "off";
}

export function listStatePreview(): ListStatePreview {
  if (!UI_PREVIEW || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("list") ?? "").trim().toLowerCase();
  if (raw === "loading" || raw === "sync") return "loading";
  if (raw === "error" || raw === "offline") return "error";
  return "off";
}

export type GrokPreviewMode = "on" | "off" | "unconfigured" | "error" | "home" | "focus" | "return" | "sending" | "sending-custom" | "sent";

export type GrokPreview = {
  mode: GrokPreviewMode;
  /** `data-grok-key` to focus. `focus` defaults to the first example (`summarize`). */
  item: string;
};

/**
 * Command palette fixtures in UI preview.
 * `?palette=home|filter|empty|focus` opens the bar on load.
 * `q` overrides the seeded query; `active` overrides the focused row for `focus`.
 */
export type PalettePreviewMode = "off" | "home" | "filter" | "empty" | "focus";

export function palettePreview(): { mode: PalettePreviewMode; query: string; active: number } {
  if (!UI_PREVIEW || typeof window === "undefined") return { mode: "off", query: "", active: 0 };
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("palette") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return { mode: "off", query: "", active: 0 };
  const query = params.get("q");
  if (raw === "filter" || raw === "search") return { mode: "filter", query: query ?? "go", active: 0 };
  if (raw === "empty" || raw === "none") return { mode: "empty", query: query ?? "zzzz-no-match", active: 0 };
  if (raw === "focus") {
    const active = Number(params.get("active") ?? "3");
    return { mode: "focus", query: query ?? "", active: Number.isFinite(active) && active >= 0 ? active : 3 };
  }
  return { mode: "home", query: query ?? "", active: 0 };
}

/** `?search=` applies a mail query to the thread list in UI preview. */
export function mailSearchPreview(): string {
  if (!UI_PREVIEW || typeof window === "undefined") return "";
  return (new URLSearchParams(window.location.search).get("search") ?? "").trim();
}

/** `?recent=1` shows sample recent searches when the field is empty. */
export function recentSearchPreview(): string[] {
  if (!UI_PREVIEW || typeof window === "undefined") return [];
  const raw = (new URLSearchParams(window.location.search).get("recent") ?? "").trim().toLowerCase();
  if (raw !== "1" && raw !== "on") return [];
  return ["from:maya@northline.co", "has:attachment"];
}

export type KeysPreviewMode = "off" | "home" | "focus" | "return";

export type KeysPreview = {
  mode: KeysPreviewMode;
  /** Shortcut id to highlight. `focus` defaults to archive. */
  item: string;
  /** Seeded filter. Empty keeps the full list. */
  query: string;
};

const KEYS_PREVIEW_OFF: KeysPreview = { mode: "off", item: "", query: "" };
const KEYS_PREVIEW_MODES: KeysPreviewMode[] = ["home", "focus", "return"];

/**
 * Keyboard shortcut cheat sheet fixtures in UI preview.
 * `?keys=home|focus|return` opens the overlay (or rings the search button for `return`).
 * `item` overrides the focused shortcut id (`archive` by default for `focus`).
 * `q` seeds the filter. `return` leaves Search focused with the presence ring, as after Escape.
 */
/** `?go=open` shows the G then a key list on load. */
export function goPreview(): boolean {
  if (!UI_PREVIEW || typeof window === "undefined") return false;
  const raw = (new URLSearchParams(window.location.search).get("go") ?? "").trim().toLowerCase();
  return raw === "1" || raw === "open" || raw === "home" || raw === "focus";
}

export function keysPreview(): KeysPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return KEYS_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("keys") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return KEYS_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim();
  const query = params.get("q") ?? "";
  const mode = KEYS_PREVIEW_MODES.includes(raw as KeysPreviewMode) ? (raw as KeysPreviewMode) : "home";
  return { mode, item, query };
}

/** Shortcut id a `?keys=focus` seed should highlight. Empty keeps the first row. */
export function keysPreviewFocusId(preview: KeysPreview): string {
  if (preview.item) return preview.item;
  if (preview.mode === "focus") return "archive";
  return "";
}

export type HubSpotPreviewMode =
  | "off"
  | "home"
  | "search"
  | "empty"
  | "unconfigured"
  | "error"
  | "focus"
  | "attached"
  | "tracking-off"
  | "loading";

export type HubSpotPreview = {
  mode: HubSpotPreviewMode;
  open: boolean;
  query: string;
  /** When false, the menu shows the token-missing callout. Ignored unless mode is on. */
  api: boolean;
  /** null keeps the stored tracking toggle. */
  tracking: boolean | null;
  error: string | null;
  attached: boolean;
  loading: boolean;
  active: number;
};

const HUBSPOT_PREVIEW_OFF: HubSpotPreview = {
  mode: "off",
  open: false,
  query: "",
  api: true,
  tracking: null,
  error: null,
  attached: false,
  loading: false,
  active: 0,
};

/**
 * Composer HubSpot fixtures in UI preview.
 * `?hubspot=home|search|empty|unconfigured|error|focus|attached|tracking-off|loading` opens the menu.
 * `q` overrides the seeded query; `active` picks the focused row for `focus`; `track=on|off` forces the switch.
 */
export function hubspotPreview(): HubSpotPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return HUBSPOT_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("hubspot") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return HUBSPOT_PREVIEW_OFF;
  const queryOverride = params.get("q");
  const activeRaw = Number(params.get("active") ?? "0");
  const active = Number.isFinite(activeRaw) && activeRaw >= 0 ? activeRaw : 0;
  const track = (params.get("track") ?? "").trim().toLowerCase();
  const tracking = track === "off" || track === "0" ? false : track === "on" || track === "1" ? true : null;
  const base: HubSpotPreview = {
    mode: "home",
    open: true,
    query: queryOverride ?? "",
    api: true,
    tracking,
    error: null,
    attached: false,
    loading: false,
    active,
  };
  if (raw === "search" || raw === "hits") return { ...base, mode: "search", query: queryOverride ?? "jordan" };
  if (raw === "empty" || raw === "none") return { ...base, mode: "empty", query: queryOverride ?? "zzzz-no-match" };
  if (raw === "unconfigured" || raw === "token" || raw === "missing") {
    return { ...base, mode: "unconfigured", query: "", api: false };
  }
  if (raw === "error") {
    return { ...base, mode: "error", query: queryOverride ?? "", error: "Could not load HubSpot records." };
  }
  if (raw === "focus") return { ...base, mode: "focus", query: queryOverride ?? "" };
  if (raw === "attached" || raw === "chips") return { ...base, mode: "attached", attached: true, query: "" };
  if (raw === "tracking-off" || raw === "track-off") return { ...base, mode: "tracking-off", tracking: false, query: "" };
  if (raw === "loading") return { ...base, mode: "loading", query: queryOverride ?? "maya", loading: true };
  return base;
}

export type ContextPreviewMode = "off" | "home" | "focus" | "label" | "remind" | "empty" | "return" | "more";

export type ContextPreview = {
  mode: ContextPreviewMode;
  /** Menu item label to focus. `focus` defaults to Rename when this is empty. */
  item: string;
  /** Which empty submenu `empty` opens. */
  panel: "label" | "remind";
};

const CONTEXT_PREVIEW_OFF: ContextPreview = { mode: "off", item: "", panel: "label" };

/**
 * Conversation context-menu fixtures in UI preview.
 * `?context=home|focus|label|remind|empty|return` opens the menu on the first list row.
 * `?context=more` focuses that row’s overflow button without opening the menu.
 * `item` overrides the focused row label (`Delete` for the danger row).
 * `panel=remind` with `empty` shows the Remind submenu with no presets.
 */
export type PickerPreviewKind = "off" | "label" | "snooze" | "move";

export type PickerPreview = {
  kind: PickerPreviewKind;
  query: string;
};

/**
 * Thread action picker fixtures in UI preview.
 * `?picker=label|snooze|move` opens that picker on the first list row.
 * `q` seeds the filter (`tomorrow`, `2h`, or a new label name).
 */
export function pickerPreview(): PickerPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return { kind: "off", query: "" };
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("picker") ?? "").trim().toLowerCase();
  const query = params.get("q") ?? "";
  if (raw === "label" || raw === "labels") return { kind: "label", query };
  if (raw === "snooze" || raw === "remind" || raw === "later") return { kind: "snooze", query };
  if (raw === "move" || raw === "folder" || raw === "folders") return { kind: "move", query };
  return { kind: "off", query: "" };
}

export function contextPreview(): ContextPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return CONTEXT_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("context") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return CONTEXT_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim();
  const panelRaw = (params.get("panel") ?? "").trim().toLowerCase();
  const panel = panelRaw === "remind" ? "remind" : "label";
  const known: ContextPreviewMode[] = ["home", "focus", "label", "remind", "empty", "return", "more"];
  const mode = known.includes(raw as ContextPreviewMode) ? (raw as ContextPreviewMode) : "home";
  return { mode, item, panel };
}

export type RenamePreviewMode = "off" | "home" | "focus" | "return";

export type RenamePreview = {
  mode: RenamePreviewMode;
};

const RENAME_PREVIEW_OFF: RenamePreview = { mode: "off" };
const RENAME_PREVIEW_MODES: RenamePreviewMode[] = ["home", "focus", "return"];

/**
 * Conversation rename fixtures in UI preview.
 * `?rename=home|focus|return` targets the first list row (or pin).
 * `home` and `focus` start inline rename on that row.
 * `return` leaves that row focused with the presence ring, as after Escape.
 */
export function renamePreview(): RenamePreview {
  if (!UI_PREVIEW || typeof window === "undefined") return RENAME_PREVIEW_OFF;
  const raw = (new URLSearchParams(window.location.search).get("rename") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return RENAME_PREVIEW_OFF;
  const mode = RENAME_PREVIEW_MODES.includes(raw as RenamePreviewMode) ? (raw as RenamePreviewMode) : "home";
  return { mode };
}

/** How a context-menu preview seed should open the menu. */
/** `?sidebar=focus` rings the current mailbox row. */
export function sidebarPreview(): "off" | "focus" {
  if (!UI_PREVIEW || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("sidebar") ?? "").trim().toLowerCase();
  if (raw === "focus" || raw === "1" || raw === "open") return "focus";
  return "off";
}

export function contextMenuSeed(preview: ContextPreview): {
  submenu: string | null;
  item: string | null;
  emptyPanel: "label" | "remind" | null;
} {
  if (preview.mode === "label") return { submenu: "Label", item: null, emptyPanel: null };
  if (preview.mode === "remind") return { submenu: "Remind me later", item: null, emptyPanel: null };
  if (preview.mode === "empty") {
    if (preview.panel === "remind") return { submenu: "Remind me later", item: null, emptyPanel: "remind" };
    return { submenu: "Label", item: null, emptyPanel: "label" };
  }
  if (preview.mode === "focus") return { submenu: null, item: preview.item || "Rename", emptyPanel: null };
  if (preview.item) return { submenu: null, item: preview.item, emptyPanel: null };
  return { submenu: null, item: null, emptyPanel: null };
}

export type PersonPreviewMode = "off" | "home" | "files" | "focus" | "mute" | "return";

export type PersonPreviewSurface = "thread" | "inspector";

export type PersonPreview = {
  mode: PersonPreviewMode;
  /** Actionable `data-person-key`. `focus` defaults to email; `file` means the first attachment. */
  item: string;
  /** Which opener to seed. `surface=inspector` uses the inspector person chip. */
  surface: PersonPreviewSurface;
};

const PERSON_PREVIEW_OFF: PersonPreview = { mode: "off", item: "", surface: "thread" };
const PERSON_PREVIEW_MODES: PersonPreviewMode[] = ["home", "files", "focus", "mute", "return"];

/**
 * Person profile fixtures in UI preview.
 * `?person=home|files|focus|mute|return` opens the popover from the thread avatar.
 * `item` overrides the focused row (`email`, `mute`, `file`, or a `file:…` key).
 * `surface=inspector` seeds the inspector person chip instead of the thread avatar.
 */
export function personPreview(): PersonPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return PERSON_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("person") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return PERSON_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim().toLowerCase();
  const surfaceRaw = (params.get("surface") ?? "").trim().toLowerCase();
  const surface: PersonPreviewSurface = surfaceRaw === "inspector" ? "inspector" : "thread";
  const mode = PERSON_PREVIEW_MODES.includes(raw as PersonPreviewMode) ? (raw as PersonPreviewMode) : "home";
  return { mode, item, surface };
}

/** Key to focus inside the seeded popover. Null keeps the default first actionable row. */
export function personPreviewFocusKey(preview: PersonPreview): string | null {
  if (preview.mode === "off" || preview.mode === "return" || preview.mode === "home") {
    return preview.item || null;
  }
  if (preview.mode === "mute") return preview.item || "mute";
  if (preview.mode === "focus") return preview.item || "email";
  if (preview.mode === "files") return preview.item || null;
  return preview.item || null;
}

export type AttachPreviewMode = "off" | "home" | "focus" | "return";

export type AttachPreview = {
  mode: AttachPreviewMode;
  /** Action chip `data-attach-key`. `focus` defaults to download. */
  item: string;
  /** Filename substring for the opener chip. Empty uses the first attachment. */
  file: string;
};

const ATTACH_PREVIEW_OFF: AttachPreview = { mode: "off", item: "", file: "" };
const ATTACH_PREVIEW_MODES: AttachPreviewMode[] = ["home", "focus", "return"];

/**
 * Attachment preview fixtures in UI preview.
 * `?attach=home|focus|return` opens the preview from an attachment chip.
 * `item` overrides the focused chip (`close`, `download`, `forward`, `attach`).
 * `file` picks the chip by filename (default: the first attachment in the thread).
 */
export function attachPreview(): AttachPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return ATTACH_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("attach") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return ATTACH_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim().toLowerCase();
  const file = (params.get("file") ?? "").trim().toLowerCase();
  const mode = ATTACH_PREVIEW_MODES.includes(raw as AttachPreviewMode) ? (raw as AttachPreviewMode) : "home";
  return { mode, item, file };
}

/** Chip key to focus inside a seeded attachment preview. Null keeps the first chip. */
export function attachPreviewFocusKey(preview: AttachPreview): string | null {
  if (preview.mode === "off" || preview.mode === "return" || preview.mode === "home") {
    return preview.item || null;
  }
  if (preview.mode === "focus") return preview.item || "download";
  return preview.item || null;
}

/** Attachment chip that a `?attach=` seed should open or ring. */
export function attachPreviewOpener(root: ParentNode, preview: AttachPreview): HTMLElement | null {
  if (preview.mode === "off") return null;
  const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-attach-opener]"));
  if (!nodes.length) return null;
  if (!preview.file) return nodes[0];
  const needle = preview.file;
  return nodes.find((el) => (el.textContent ?? "").toLowerCase().includes(needle)) ?? nodes[0];
}

export type HtmlPreviewMode = "off" | "home" | "return";

export type HtmlPreview = {
  mode: HtmlPreviewMode;
};

const HTML_PREVIEW_OFF: HtmlPreview = { mode: "off" };
const HTML_PREVIEW_MODES: HtmlPreviewMode[] = ["home", "return"];

/**
 * Rendered-HTML preview fixtures in UI preview.
 * `?html=home|return` opens the overlay from the rich-mail expand control.
 */
export function htmlPreview(): HtmlPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return HTML_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("html") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return HTML_PREVIEW_OFF;
  const mode = HTML_PREVIEW_MODES.includes(raw as HtmlPreviewMode) ? (raw as HtmlPreviewMode) : "home";
  return { mode };
}

/** Expand control that a `?html=` seed should open or ring. */
export function htmlPreviewOpener(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-html-opener]");
}

/** Avatar button or person chip that a `?person=` seed should open or ring. */
export function personPreviewOpener(root: ParentNode, preview: PersonPreview): HTMLElement | null {
  if (preview.mode === "off") return null;
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>(`[data-person-opener][data-person-surface="${preview.surface}"]`),
  );
  const others = nodes.filter((el) => el.dataset.personSelf !== "1");
  const pool = others.length ? others : nodes;
  const fileCount = (el: HTMLElement) => {
    const count = Number(el.dataset.personFiles ?? "0");
    return Number.isFinite(count) ? count : 0;
  };
  const withFiles = pool.filter((el) => fileCount(el) > 0);
  const richest = withFiles.reduce<HTMLElement | null>(
    (best, el) => (!best || fileCount(el) > fileCount(best) ? el : best),
    null,
  );
  const match = preview.mode === "files" ? (richest ?? pool[0] ?? null) : (pool[0] ?? null);
  if (!match) return null;
  if (match.matches("button, [role='button']")) return match;
  return match.querySelector<HTMLElement>("button.avatar, [role='button']") ?? match;
}

export type RawPreviewMode = "off" | "home" | "plain" | "mime" | "html" | "focus" | "return";

export type RawPreviewSection = "headers" | "plain" | "mime" | "html";

export type RawPreview = {
  mode: RawPreviewMode;
  /** Chip `data-raw-key`. `focus` defaults to close. */
  item: string;
};

const RAW_PREVIEW_OFF: RawPreview = { mode: "off", item: "" };
const RAW_PREVIEW_MODES: RawPreviewMode[] = ["home", "plain", "mime", "html", "focus", "return"];
const RAW_PREVIEW_SECTIONS: RawPreviewSection[] = ["headers", "plain", "mime", "html"];

/**
 * View Raw fixtures in UI preview.
 * `?raw=home|plain|mime|html|focus|return` opens the sheet from the first message bubble.
 * `item` overrides the focused chip (`headers`, `plain`, `mime`, `html`, `close`).
 * `return` leaves that bubble focused with the presence ring, as after Escape.
 */
export function rawPreview(): RawPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return RAW_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("raw") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return RAW_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim().toLowerCase();
  const mode = RAW_PREVIEW_MODES.includes(raw as RawPreviewMode) ? (raw as RawPreviewMode) : "home";
  return { mode, item };
}

/** Section a `?raw=` seed should show. `focus` stays on headers unless `item` names a section. */
export function rawPreviewSection(preview: RawPreview): RawPreviewSection {
  if (preview.mode === "plain" || preview.mode === "mime" || preview.mode === "html") return preview.mode;
  if (preview.mode === "focus" && RAW_PREVIEW_SECTIONS.includes(preview.item as RawPreviewSection)) {
    return preview.item as RawPreviewSection;
  }
  return "headers";
}

/** Chip key to focus inside a seeded View Raw sheet. Null keeps the open section. */
export function rawPreviewFocusKey(preview: RawPreview): string | null {
  if (preview.mode === "off" || preview.mode === "return") return null;
  if (preview.mode === "focus") return preview.item || "close";
  if (preview.mode === "home") return preview.item || "headers";
  return preview.item || preview.mode;
}

/** Message bubble that a `?raw=` seed should open or ring. */
export function rawPreviewOpener(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-raw-opener]");
}

export type FindPreviewMode = "off" | "home" | "hits" | "empty" | "focus" | "return";

export type FindPreview = {
  mode: FindPreviewMode;
  /** Overrides the seeded query. `hits` and `focus` default to a word in the sample thread. */
  query: string;
  /** Chip `data-find-key`. `focus` defaults to next. */
  item: string;
};

const FIND_PREVIEW_OFF: FindPreview = { mode: "off", query: "", item: "" };
const FIND_PREVIEW_MODES: FindPreviewMode[] = ["home", "hits", "empty", "focus", "return"];

/**
 * Find-in-thread fixtures in UI preview.
 * `?find=home|hits|empty|focus|return` opens the chrome find bar (or rings the list row for `return`).
 * `q` overrides the seeded query; `item` overrides the focused chip (`prev`, `next`, `close`).
 * `return` leaves the selected conversation focused with the presence ring, as after Escape.
 */
export function findPreview(): FindPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return FIND_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("find") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return FIND_PREVIEW_OFF;
  const query = (params.get("q") ?? "").trim();
  const item = (params.get("item") ?? "").trim().toLowerCase();
  const mode = FIND_PREVIEW_MODES.includes(raw as FindPreviewMode) ? (raw as FindPreviewMode) : "home";
  return { mode, query, item };
}

/** Query a `?find=` seed should open with. */
export function findPreviewQuery(preview: FindPreview): string {
  if (preview.query) return preview.query;
  if (preview.mode === "hits" || preview.mode === "focus") return "lodge";
  if (preview.mode === "empty") return "zzzz-no-match";
  return "";
}

/** Chip key to focus inside a seeded find bar. Null keeps the query field. */
export function findPreviewFocusKey(preview: FindPreview): string | null {
  if (preview.mode !== "focus") return preview.item || null;
  return preview.item || "next";
}

export type SettingsPreviewMode = "off" | "home" | "focus" | "return";

export type SettingsPreviewSection =
  | "general"
  | "compose"
  | "accounts"
  | "stats"
  | "theme"
  | "shortcuts"
  | "labels"
  | "filters"
  | "integrations"
  | "review"
  | "sidebar"
  | "threadlist"
  | "reading"
  | "labs"
  | "devices";

export type SettingsPreview = {
  mode: SettingsPreviewMode;
  /** Open pane. Defaults to accounts, the sidebar opener. */
  section: SettingsPreviewSection;
  /** `data-settings-key` to focus. `home` defaults to the filter; `focus` defaults to the section. */
  item: string;
  /** Seeded section filter. */
  query: string;
};

const SETTINGS_PREVIEW_OFF: SettingsPreview = { mode: "off", section: "accounts", item: "", query: "" };
const SETTINGS_PREVIEW_MODES: SettingsPreviewMode[] = ["home", "focus", "return"];
const SETTINGS_PREVIEW_SECTIONS: SettingsPreviewSection[] = [
  "general",
  "compose",
  "accounts",
  "stats",
  "theme",
  "shortcuts",
  "labels",
  "filters",
  "integrations",
  "review",
  "sidebar",
  "threadlist",
  "reading",
  "labs",
  "devices",
];

/**
 * Settings modal fixtures in UI preview.
 * `?settings=home|focus|return` opens the modal (or rings the sidebar account button for `return`).
 * `section` picks the pane (`accounts` by default). `item` overrides the focused chip or nav row.
 * `q` seeds the section filter. `home` focuses that filter.
 * `return` leaves the account button focused with the presence ring, as after Escape.
 */
export function settingsPreview(): SettingsPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return SETTINGS_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("settings") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return SETTINGS_PREVIEW_OFF;
  const sectionRaw = (params.get("section") ?? "").trim().toLowerCase();
  const section = SETTINGS_PREVIEW_SECTIONS.includes(sectionRaw as SettingsPreviewSection)
    ? (sectionRaw as SettingsPreviewSection)
    : "accounts";
  const item = (params.get("item") ?? "").trim().toLowerCase();
  const query = params.get("q") ?? "";
  const mode = SETTINGS_PREVIEW_MODES.includes(raw as SettingsPreviewMode) ? (raw as SettingsPreviewMode) : "home";
  return { mode, section, item, query };
}

/** Chip or nav key to focus inside a seeded settings modal. Null keeps the filter. */
export function settingsPreviewFocusKey(preview: SettingsPreview): string | null {
  if (preview.mode === "off" || preview.mode === "return") return null;
  if (preview.mode === "focus") return preview.item || preview.section;
  return preview.item || "filter";
}

const GROK_PREVIEW_ON: GrokPreview = { mode: "on", item: "" };

/**
 * Grok Bot fixtures in UI preview.
 * `?grok=home|focus|return|warn|error|off|sending|sent` (also `unconfigured` / `key`).
 * `home` opens the modal. `focus` opens with an example chip or action focused.
 * `item` overrides the focused `data-grok-key` (`summarize` by default for `focus`).
 * `return` leaves the header Grok Bot button focused with the presence ring, as after Escape.
 * `warn` / `unconfigured` / `key` keep the not-configured callout. `error` keeps the send failure.
 * `off` keeps the trigger visible while the plugin is turned off.
 */
export function grokPreview(): GrokPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return GROK_PREVIEW_ON;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("grok") ?? "").trim().toLowerCase();
  const item = (params.get("item") ?? "").trim().toLowerCase();
  if (!raw || raw === "1" || raw === "on") return { mode: "on", item };
  if (raw === "0" || raw === "off") return { mode: "off", item };
  if (raw === "unconfigured" || raw === "warn" || raw === "key") return { mode: "unconfigured", item };
  if (raw === "error") return { mode: "error", item };
  if (raw === "home" || raw === "focus" || raw === "return" || raw === "sending" || raw === "sending-custom" || raw === "sent") return { mode: raw, item };
  return { mode: "on", item };
}

/** Chip or action key to focus inside a seeded Grok modal. Null keeps the prompt. */
export function grokPreviewFocusKey(preview: GrokPreview): string | null {
  if (preview.mode === "focus") return preview.item || "summarize";
  if (preview.mode === "home" || preview.mode === "sending" || preview.mode === "sending-custom" || preview.mode === "sent" || preview.mode === "error" || preview.mode === "unconfigured" || preview.mode === "off") {
    return preview.item || null;
  }
  return null;
}

/** Header button that a `?grok=` seed should open or ring. */
export function grokPreviewOpener(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-grok-opener]");
}

export type GrokTestPreview = "off" | "sending" | "ok" | "error";

/**
 * Settings → Grok Bot test row in UI preview. `?grokTest=sending|ok|error` seeds that state.
 * A click on Send test in preview runs a fake 600 ms send that ends in `ok`, or in `error` for `?grokTest=error`.
 */
export function grokTestPreview(): GrokTestPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("grokTest") ?? "").trim().toLowerCase();
  return raw === "sending" || raw === "ok" || raw === "error" ? raw : "off";
}

export function grokPreviewMode(): GrokPreviewMode {
  return grokPreview().mode;
}

export type LabelPreviewMode = "off" | "home" | "focus" | "return";

export type LabelPreview = {
  mode: LabelPreviewMode;
  /** Label name substring. Empty uses the first label. */
  name: string;
  /** `data-label-color-key`. `home` defaults to `default`; `focus` defaults to a palette swatch. */
  item: string;
};

const LABEL_PREVIEW_OFF: LabelPreview = { mode: "off", name: "", item: "" };
const LABEL_PREVIEW_MODES: LabelPreviewMode[] = ["home", "focus", "return"];

/**
 * Label color picker fixtures in UI preview.
 * `?label=home|focus|return` opens Settings → Labels (or rings the swatch for `return`).
 * `name` picks the label (default: the first). `item` overrides the focused swatch
 * (`default`, a palette hex without `#`, or a zero-based index including Default).
 * `return` leaves that color swatch focused with the presence ring, as after Escape.
 */
export function labelPreview(): LabelPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return LABEL_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("label") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return LABEL_PREVIEW_OFF;
  const name = (params.get("name") ?? "").trim().toLowerCase();
  const item = (params.get("item") ?? "").trim().toLowerCase().replace(/^#/, "");
  const mode = LABEL_PREVIEW_MODES.includes(raw as LabelPreviewMode) ? (raw as LabelPreviewMode) : "home";
  return { mode, name, item };
}

/** Swatch key to focus inside a seeded color picker. Null keeps Default. */
export function labelPreviewFocusKey(preview: LabelPreview): string | null {
  if (preview.mode === "off" || preview.mode === "return") return null;
  if (preview.mode === "focus") return preview.item || "fb4c2f";
  return preview.item || "default";
}

export type RecipientPreviewMode = "off" | "home" | "focus" | "return" | "typeahead";

export type RecipientPreviewLane = "to" | "cc" | "bcc";

export type RecipientPreview = {
  mode: RecipientPreviewMode;
  /** Lane to expand or search. Defaults to To. */
  lane: RecipientPreviewLane;
  /** Typeahead query. Empty opens the ranked list. */
  query: string;
  /** Highlighted typeahead row. `typeahead` defaults to the second person. */
  active: number;
  /** `done` focuses the Done button in `focus`. */
  item: string;
};

const RECIPIENT_PREVIEW_OFF: RecipientPreview = {
  mode: "off",
  lane: "to",
  query: "",
  active: 0,
  item: "",
};
const RECIPIENT_PREVIEW_MODES: RecipientPreviewMode[] = ["home", "focus", "return", "typeahead"];
const RECIPIENT_PREVIEW_LANES: RecipientPreviewLane[] = ["to", "cc", "bcc"];

/**
 * Recipient header fixtures in UI preview.
 * `?recipients=home|focus|return|typeahead` targets the compose addressing bar.
 * `home` leaves the collapsed summary. `focus` expands To / Cc / Bcc (`lane`, or `item=done`).
 * `typeahead` opens the people list (`q` query, `active` row). `return` rings the summary, as after Escape.
 */
export function recipientPreview(): RecipientPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return RECIPIENT_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("recipients") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return RECIPIENT_PREVIEW_OFF;
  const laneRaw = (params.get("lane") ?? "").trim().toLowerCase();
  const lane = RECIPIENT_PREVIEW_LANES.includes(laneRaw as RecipientPreviewLane)
    ? (laneRaw as RecipientPreviewLane)
    : "to";
  const query = params.get("q") ?? "";
  const activeParam = params.get("active");
  const activeRaw = activeParam == null || activeParam.trim() === "" ? Number.NaN : Number(activeParam);
  const item = (params.get("item") ?? "").trim().toLowerCase();
  const mode = RECIPIENT_PREVIEW_MODES.includes(raw as RecipientPreviewMode)
    ? (raw as RecipientPreviewMode)
    : "home";
  const active =
    Number.isFinite(activeRaw) && activeRaw >= 0 ? activeRaw : mode === "typeahead" ? 1 : 0;
  return { mode, lane, query, active, item };
}

/** Summary button that a `?recipients=` seed should ring after Escape. */
export function recipientPreviewOpener(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-recipient-opener]");
}

export type SlackPreviewMode = "off" | "home" | "focus" | "return" | "attach";

export type SlackPreview = {
  mode: SlackPreviewMode;
  /** Channel row to highlight. `focus` defaults to the second conversation. */
  active: number;
  /** `attach`, `cancel`, `send`, or a channel id. */
  item: string;
};

const SLACK_PREVIEW_OFF: SlackPreview = { mode: "off", active: 0, item: "" };
const SLACK_PREVIEW_MODES: SlackPreviewMode[] = ["home", "focus", "return", "attach"];

/**
 * Send-to-Slack fixtures in UI preview.
 * `?slack=home|focus|return|attach` opens the popover (or rings the header button for `return`).
 * `focus` highlights a channel (`active`, default the second row). `attach` turns the
 * attachments chip on. `item` overrides the focused control (`attach`, `cancel`, `send`, or a channel id).
 * `return` leaves Send to Slack focused with the presence ring, as after Escape.
 */
export function slackPreview(): SlackPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return SLACK_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("slack") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return SLACK_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim();
  const activeParam = params.get("active");
  const activeRaw = activeParam == null || activeParam.trim() === "" ? Number.NaN : Number(activeParam);
  const mode = SLACK_PREVIEW_MODES.includes(raw as SlackPreviewMode) ? (raw as SlackPreviewMode) : "home";
  const active = Number.isFinite(activeRaw) && activeRaw >= 0 ? activeRaw : mode === "focus" ? 1 : 0;
  return { mode, active, item };
}

/** Header button that a `?slack=` seed should open or ring. */
export function slackPreviewOpener(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-slack-opener]");
}

export type ReplyPreviewMode = "off" | "home" | "focus" | "return";

export type ReplyPreviewItem = "" | "reply" | "replyAll";

export type ReplyPreview = {
  mode: ReplyPreviewMode;
  /** Row to highlight. `focus` defaults to Reply so the checked wash stays visible. */
  item: ReplyPreviewItem;
};

const REPLY_PREVIEW_OFF: ReplyPreview = { mode: "off", item: "" };
const REPLY_PREVIEW_MODES: ReplyPreviewMode[] = ["home", "focus", "return"];

function replyPreviewItem(raw: string): ReplyPreviewItem {
  const value = raw.trim().toLowerCase().replace(/[\s_-]/g, "");
  if (value === "reply") return "reply";
  if (value === "replyall") return "replyAll";
  return "";
}

/**
 * Reply / Reply all menu fixtures in UI preview.
 * `?reply=home|focus|return` targets the composer addressing trigger.
 * `home` opens the menu on the checked row. `focus` highlights a row
 * (`item=reply|replyAll`; default Reply) so the checked charcoal wash stays visible.
 * `return` leaves the trigger focused with the presence ring, as after Escape.
 */
export function replyPreview(): ReplyPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return REPLY_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("reply") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return REPLY_PREVIEW_OFF;
  const mode = REPLY_PREVIEW_MODES.includes(raw as ReplyPreviewMode) ? (raw as ReplyPreviewMode) : "home";
  const item = replyPreviewItem(params.get("item") ?? "") || (mode === "focus" ? "reply" : "");
  return { mode, item };
}

/** Addressing trigger that a `?reply=` seed should open or ring. */
export function replyPreviewOpener(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-reply-opener]");
}

/** Color swatch that a `?label=` seed should open or ring. */
export function labelPreviewOpener(root: ParentNode, preview: LabelPreview): HTMLElement | null {
  if (preview.mode === "off") return null;
  const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-label-opener]"));
  if (!nodes.length) return null;
  if (!preview.name) return nodes[0];
  const needle = preview.name;
  return (
    nodes.find((el) => (el.getAttribute("aria-label") ?? "").toLowerCase().includes(needle)) ?? nodes[0]
  );
}


export type FilesPreview = {
  /** Load the sample mailbox with files (`?files=1`, or any `?files=` value). */
  seed: boolean;
  /** `?files=rail` opens the first thread on its Files view. */
  rail: boolean;
  /** `?filesq=` types into the Files view filter. */
  filter: string;
  /** `?remote=loading|error|ratelimit` shows the Gmail status line under the files in the command bar. */
  remote: "off" | "loading" | "error" | "ratelimit";
};

const FILES_PREVIEW_OFF: FilesPreview = { seed: false, rail: false, filter: "", remote: "off" };

/**
 * Attachment search fixtures in UI preview (#34). `?files=1` loads a small mailbox with files;
 * `?palette=filter&q=invoice` then shows the Files section, `?files=rail` the Files view with its filter.
 */
export function filesPreview(): FilesPreview {
  if (!UI_PREVIEW || typeof window === "undefined") return FILES_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("files") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return FILES_PREVIEW_OFF;
  const remote = (params.get("remote") ?? "").trim().toLowerCase();
  return {
    seed: true,
    rail: raw === "rail",
    filter: params.get("filesq") ?? "",
    remote: remote === "loading" || remote === "error" || remote === "ratelimit" ? remote : "off",
  };
}

/**
 * Settings › General › Updates fixtures in UI preview: `?update=checking|available|downloading|verifying|ready|restarting|error|current`.
 * `percent` moves the downloading bar (default 36). Null outside preview and without the param.
 */
export function updatePreview(): AppUpdateStatus | null {
  if (!UI_PREVIEW || typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("update") ?? "").trim().toLowerCase();
  const base = { version: "0.1.9", current: "0.1.8", packaged: true };
  const percent = Math.max(0, Math.min(100, Number(params.get("percent") ?? 36) || 0));
  const total = 118_400_000;
  switch (raw) {
    case "idle":
      return { ...base, phase: "idle", version: "0.1.8" };
    case "checking":
      return { ...base, phase: "checking", version: "0.1.8" };
    case "current":
      return { ...base, phase: "current", version: "0.1.8" };
    case "available":
      return { ...base, phase: "available" };
    case "downloading":
      return {
        ...base,
        phase: "downloading",
        percent,
        transferred: Math.round((total * percent) / 100),
        total,
        bytesPerSecond: 3_100_000,
      };
    case "verifying":
      return { ...base, phase: "verifying", percent: 100, transferred: total, total };
    case "ready":
      return { ...base, phase: "ready", percent: 100, transferred: total, total };
    case "restarting":
      return { ...base, phase: "restarting", percent: 100, transferred: total, total };
    case "error":
      return { ...base, phase: "error", version: "0.1.8", message: "The update download was interrupted. Check your connection and try again." };
    default:
      return null;
  }
}

export type SignaturePreviewAccount = {
  email: string;
  displayName: string;
  name: string;
  color: "green" | "purple" | "orange";
  title?: string;
  company?: string;
  phone?: string;
  website?: string;
};

const SIGNATURE_PREVIEW_ACCOUNTS: SignaturePreviewAccount[] = [
  { email: "jordan@ellisdesign.co", displayName: "Ellis Design", name: "Jordan Ellis", color: "green", title: "Founder", company: "Ellis Design", phone: "8015550142", website: "https://ellisdesign.co" },
  { email: "hello@ellisdesign.co", displayName: "Shared studio inbox", name: "Ellis Design", color: "purple" },
  { email: "jordan.ellis@gmail.com", displayName: "Personal", name: "Jordan Ellis", color: "orange" },
];

/**
 * Settings → Signature accounts in UI preview. `?sigAccounts=1|3` stands in for that many Gmail
 * accounts (Jordan Ellis sample data). Null outside UI preview or without the param.
 */
export function signaturePreviewAccounts(): SignaturePreviewAccount[] | null {
  if (!UI_PREVIEW || typeof window === "undefined") return null;
  const raw = Number(new URLSearchParams(window.location.search).get("sigAccounts") ?? "");
  if (!Number.isFinite(raw) || raw < 1) return null;
  return SIGNATURE_PREVIEW_ACCOUNTS.slice(0, Math.min(3, Math.round(raw)));
}

/**
 * Spaces fixtures in UI preview. `?spaces=overview|threads|timeline|people|files|configure|building`
 * loads a mailbox shaped like the Figma frames and opens Spaces on that screen.
 */
export function spacesPreview(): { mode: string } | null {
  if (!UI_PREVIEW || typeof window === "undefined") return null;
  const raw = (new URLSearchParams(window.location.search).get("spaces") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return null;
  return { mode: raw };
}

/**
 * Calendar invite fixtures in UI preview: `?invites=list|meet|teams|zoom|webex|canceled|spaces`.
 * `?cal=none|read|events` sets Calendar access (default events) so the connect prompt can be shot.
 */
export function invitesPreview(): { mode: string; access: "none" | "read" | "events" } | null {
  if (!UI_PREVIEW || typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("invites") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return null;
  const cal = (params.get("cal") ?? "").trim().toLowerCase();
  return { mode: raw, access: cal === "none" || cal === "read" ? cal : "events" };
}

/** Smart card gallery and in-context thread shots: `?smartcards=gallery|github|bill|bill-fallback|flight`. */
export function smartCardsPreview(): { mode: string } | null {
  if (!UI_PREVIEW || typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("smartcards") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return null;
  return { mode: raw };
}

/** Message bubbles + fake Dean typing demo: `?bubbles=1` seeds a short Dean/Ryan thread. */
export function bubblesPreview(): boolean {
  if (!UI_PREVIEW || typeof window === "undefined") return false;
  const raw = (new URLSearchParams(window.location.search).get("bubbles") ?? "").trim().toLowerCase();
  return raw === "1" || raw === "on" || raw === "dean";
}
