import { track } from "./analytics";

export type Theme = "system" | "light" | "dark";

const STORAGE_KEY = "z8l-theme";
const listeners = new Set<() => void>();

let theme: Theme = loadTheme();

function loadTheme(): Theme {
  try {
    if (import.meta.env.Z8L_UI_PREVIEW === true && typeof window !== "undefined") {
      const preview = (new URLSearchParams(window.location.search).get("theme") ?? "").trim().toLowerCase();
      if (preview === "light" || preview === "dark") return preview;
    }
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    /* ignore */
  }
  return "dark";
}

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTheme() {
  return theme;
}

/** Re-read the theme mode after a remote settings apply. */
export function reloadTheme() {
  theme = loadTheme();
  applyTheme(theme);
  emit();
}

export function setTheme(next: Theme) {
  if (next !== theme) track("feature_used", { feature: "setting_changed", setting: "theme", result: next });
  theme = next;
  localStorage.setItem(STORAGE_KEY, next);
  applyTheme(next);
  emit();
}

function syncNativeChrome(next: Theme = theme) {
  if (window.z8l) document.documentElement.classList.add("electron");
  window.z8l?.setTheme?.(next);
}

export function applyTheme(next: Theme = theme) {
  const root = document.documentElement;
  if (next === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", next);
  syncNativeChrome(next);
  window.dispatchEvent(new Event("z8l-theme-change"));
}

applyTheme(theme);
