/** True when Z8L_UI_PREVIEW=1 — login-free sample mailbox for nightly UI polish. */
export function isUiPreviewEnv(): boolean {
  const raw = import.meta.env.Z8L_UI_PREVIEW;
  return raw === true || raw === "true" || raw === "1";
}

/** Jev fixtures in UI preview. Default is on so chips and order chrome are reachable. */
export type JevPreviewMode = "on" | "off" | "pending";

export function jevPreviewMode(): JevPreviewMode {
  if (!isUiPreviewEnv() || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("jev") ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "off" || raw === "key" || raw === "unconfigured") return "off";
  if (raw === "pending" || raw === "classifying") return "pending";
  return "on";
}

export type GrokPreviewMode = "on" | "off" | "unconfigured" | "error";

/**
 * Command palette fixtures in UI preview.
 * `?palette=home|filter|empty|focus` opens the bar on load.
 * `q` overrides the seeded query; `active` overrides the focused row for `focus`.
 */
export type PalettePreviewMode = "off" | "home" | "filter" | "empty" | "focus";

export function palettePreview(): { mode: PalettePreviewMode; query: string; active: number } {
  if (!isUiPreviewEnv() || typeof window === "undefined") return { mode: "off", query: "", active: 0 };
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

/**
 * Grok Bot fixtures in UI preview.
 * Default is on (header button + clean modal). Use ?grok=unconfigured / off / error for callout states.
 */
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
  if (!isUiPreviewEnv() || typeof window === "undefined") return HUBSPOT_PREVIEW_OFF;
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

export type ContextPreviewMode = "off" | "home" | "focus" | "label" | "remind" | "empty" | "return";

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
 * `item` overrides the focused row label (`Delete` for the danger row).
 * `panel=remind` with `empty` shows the Remind submenu with no presets.
 */
export function contextPreview(): ContextPreview {
  if (!isUiPreviewEnv() || typeof window === "undefined") return CONTEXT_PREVIEW_OFF;
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("context") ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "off") return CONTEXT_PREVIEW_OFF;
  const item = (params.get("item") ?? "").trim();
  const panelRaw = (params.get("panel") ?? "").trim().toLowerCase();
  const panel = panelRaw === "remind" ? "remind" : "label";
  const known: ContextPreviewMode[] = ["home", "focus", "label", "remind", "empty", "return"];
  const mode = known.includes(raw as ContextPreviewMode) ? (raw as ContextPreviewMode) : "home";
  return { mode, item, panel };
}

/** How a context-menu preview seed should open the menu. */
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

export function grokPreviewMode(): GrokPreviewMode {
  if (!isUiPreviewEnv() || typeof window === "undefined") return "on";
  const raw = (new URLSearchParams(window.location.search).get("grok") ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "off") return "off";
  if (raw === "unconfigured" || raw === "warn" || raw === "key") return "unconfigured";
  if (raw === "error") return "error";
  return "on";
}
