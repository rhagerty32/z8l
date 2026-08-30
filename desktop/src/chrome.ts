import { desktopAPI } from "./desktopApi";

const STORAGE_KEY = "z8l-traffic-lights";
const listeners = new Set<() => void>();

let showTrafficLights = loadShowTrafficLights();

function loadShowTrafficLights(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "0" || stored === "false") return false;
    if (stored === "1" || stored === "true") return true;
  } catch {
    /* ignore */
  }
  return false;
}

function emit() {
  for (const listener of listeners) listener();
}

function hasWindowControls() {
  const api = desktopAPI();
  return Boolean(api?.windowClose && api?.windowMinimize && api?.windowZoom);
}

export function subscribeTrafficLights(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getShowTrafficLights() {
  return showTrafficLights;
}

export function applyTrafficLights(enabled: boolean = showTrafficLights) {
  const api = desktopAPI();
  if (!api?.setCustomTrafficLights) return;
  void api.setCustomTrafficLights(Boolean(enabled && hasWindowControls()));
}

export function setShowTrafficLights(next: boolean) {
  showTrafficLights = next;
  try {
    localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  } catch {
    /* ignore */
  }
  applyTrafficLights(next);
  emit();
}

applyTrafficLights();
