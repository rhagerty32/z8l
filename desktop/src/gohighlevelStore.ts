import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";
import { isUiPreviewEnv } from "./uiPreview";

export type GoHighLevelState = {
  configured: boolean;
  locationId: string;
  /** Composer toggle: log sent mail as a note on matched GoHighLevel contacts. */
  logOnSend: boolean;
  /** Opt-in: show read-only GoHighLevel email history on contact pages. Default off. */
  historyEnabled: boolean;
};

const LOG_KEY = "z8l.gohighlevelLogOnSend";
const HISTORY_KEY = "z8l.gohighlevelHistoryEnabled";

function loadLogOnSend(): boolean {
  try {
    return localStorage.getItem(LOG_KEY) === "1";
  } catch {
    return false;
  }
}

const listeners = new Set<() => void>();
function loadHistoryEnabled(): boolean {
  try {
    return localStorage.getItem(HISTORY_KEY) === "1";
  } catch {
    return false;
  }
}

let snapshot: GoHighLevelState = {
  configured: isUiPreviewEnv(),
  locationId: "",
  logOnSend: loadLogOnSend(),
  historyEnabled: loadHistoryEnabled(),
};

function emit() {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<GoHighLevelState>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function subscribeGoHighLevel(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getGoHighLevel(): GoHighLevelState {
  return snapshot;
}

/** Re-read the log-on-send switch after a remote settings apply. */
export function reloadGoHighLevel() {
  setState({ logOnSend: loadLogOnSend(), historyEnabled: loadHistoryEnabled() });
}

export async function refreshGoHighLevelStatus() {
  if (isUiPreviewEnv()) {
    setState({ configured: true });
    return;
  }
  const api = desktopAPI();
  if (!api?.gohighlevelStatus) {
    setState({ configured: false, locationId: "" });
    return;
  }
  try {
    const status = await api.gohighlevelStatus();
    setState({ configured: Boolean(status?.configured), locationId: status?.locationId ?? "" });
  } catch {
    setState({ configured: false, locationId: "" });
  }
}

export async function saveGoHighLevelCredentials(token: string, locationId: string) {
  const api = desktopAPI();
  if (!api?.gohighlevelSetCredentials) throw new Error("GoHighLevel needs the Electron app.");
  const status = await api.gohighlevelSetCredentials(token, locationId);
  setState({ configured: Boolean(status?.configured), locationId: status?.locationId ?? "" });
}

export async function disconnectGoHighLevel() {
  const api = desktopAPI();
  if (api?.gohighlevelDisconnect) {
    const status = await api.gohighlevelDisconnect();
    setState({ configured: Boolean(status?.configured), locationId: status?.locationId ?? "" });
  } else {
    setState({ configured: false, locationId: "" });
  }
}

export function setGoHighLevelLogOnSend(on: boolean) {
  try {
    localStorage.setItem(LOG_KEY, on ? "1" : "0");
    // Settings sync watches z8l.gohighlevelLogOnSend. The token stays in gohighlevel-token.bin.
  } catch {
    /* ignore */
  }
  setState({ logOnSend: on });
}

export function setGoHighLevelHistoryEnabled(on: boolean) {
  try {
    localStorage.setItem(HISTORY_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  setState({ historyEnabled: on });
}

export function useGoHighLevel() {
  return useSyncExternalStore(subscribeGoHighLevel, getGoHighLevel, getGoHighLevel);
}

export const GOHIGHLEVEL_PREVIEW_CONTACTS = [
  {
    id: "preview-1",
    name: "Sam Lee",
    email: "sam@example.com",
    phone: "",
    companyName: "Acme",
    tags: ["vip", "lead"],
    assignedTo: "",
  },
];

export const GOHIGHLEVEL_PREVIEW_WORKFLOWS = [
  { id: "preview-w1", name: "Welcome sequence", status: "published" },
  { id: "preview-w2", name: "Reactivation", status: "draft" },
];
