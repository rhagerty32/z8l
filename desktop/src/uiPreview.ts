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
export function grokPreviewMode(): GrokPreviewMode {
  if (!isUiPreviewEnv() || typeof window === "undefined") return "on";
  const raw = (new URLSearchParams(window.location.search).get("grok") ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "off") return "off";
  if (raw === "unconfigured" || raw === "warn" || raw === "key") return "unconfigured";
  if (raw === "error") return "error";
  return "on";
}
