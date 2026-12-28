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

export function subscribeTrafficLights(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getShowTrafficLights() {
  return showTrafficLights;
}

export function reloadTrafficLights(): void {
  showTrafficLights = loadShowTrafficLights();
  applyTrafficLights(showTrafficLights);
  emit();
}

export function applyTrafficLights(_enabled: boolean = showTrafficLights) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.trafficLights = showTrafficLights ? "true" : "false";
  }
  const api = desktopAPI();
  if (!api?.setCustomTrafficLights) return;
  void api.setCustomTrafficLights(false);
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
