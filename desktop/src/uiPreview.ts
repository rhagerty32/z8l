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

/**
 * Grok Bot fixtures in UI preview.
 * Default is on (header button + clean modal). Use ?grok=unconfigured / off / error for callout states.
 */
export type GrokPreviewMode = "on" | "off" | "unconfigured" | "error";

export function grokPreviewMode(): GrokPreviewMode {
  if (!isUiPreviewEnv() || typeof window === "undefined") return "on";
  const raw = (new URLSearchParams(window.location.search).get("grok") ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "off") return "off";
  if (raw === "unconfigured" || raw === "warn" || raw === "key") return "unconfigured";
  if (raw === "error") return "error";
  return "on";
}
