import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";

export type HubSpotPrefs = {
  bccAddress: string;
  trackingEnabled: boolean;
};

export type HubSpotState = HubSpotPrefs & { apiConfigured: boolean };

const STORAGE_KEY = "z8l-hubspot";
const listeners = new Set<() => void>();

const DEFAULTS: HubSpotPrefs = {
  bccAddress: "",
  trackingEnabled: true,
};

function looksLikeEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function load(): HubSpotPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<HubSpotPrefs>;
    return {
      bccAddress: typeof parsed.bccAddress === "string" ? parsed.bccAddress : DEFAULTS.bccAddress,
      trackingEnabled:
        typeof parsed.trackingEnabled === "boolean" ? parsed.trackingEnabled : DEFAULTS.trackingEnabled,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let prefs: HubSpotPrefs = load();
let apiConfigured = false;
let snapshot: HubSpotState = { ...prefs, apiConfigured };

function emit() {
  snapshot = { ...prefs, apiConfigured };
  for (const listener of listeners) listener();
}

export function subscribeHubSpot(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getHubSpot(): HubSpotState {
  return snapshot;
}

export function setHubSpot(next: HubSpotPrefs | ((prev: HubSpotPrefs) => HubSpotPrefs)) {
  prefs = typeof next === "function" ? next(prefs) : next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota / private mode */
  }
  emit();
}

export function setHubSpotBccAddress(bccAddress: string) {
  setHubSpot((prev) => ({ ...prev, bccAddress }));
}

export function setHubSpotTracking(trackingEnabled: boolean) {
  setHubSpot((prev) => ({ ...prev, trackingEnabled }));
}

export function hubspotAddressConfigured(address = prefs.bccAddress) {
  return looksLikeEmail(address.trim());
}

export function hubspotApiConfigured() {
  return apiConfigured;
}

export function setHubSpotApiConfigured(value: boolean) {
  if (apiConfigured === value) return;
  apiConfigured = value;
  emit();
}

export function refreshHubSpotApi() {
  const api = desktopAPI();
  if (!api?.hubspotStatus) {
    setHubSpotApiConfigured(false);
    return;
  }
  void api
    .hubspotStatus()
    .then((status) => setHubSpotApiConfigured(Boolean(status?.configured)))
    .catch(() => setHubSpotApiConfigured(false));
}

export function hubspotComposerEnabled() {
  return hubspotAddressConfigured() || apiConfigured;
}

export function useHubSpot() {
  return useSyncExternalStore(subscribeHubSpot, getHubSpot, getHubSpot);
}

/** Valid HubSpot BCC to attach at send time only — never written into composer draft state. */
export function hubspotSendBcc(): string | null {
  if (!prefs.trackingEnabled) return null;
  const address = prefs.bccAddress.trim().toLowerCase();
  return looksLikeEmail(address) ? address : null;
}

export function mergeHubSpotBcc(existing: string[] = []): string[] {
  const extra = hubspotSendBcc();
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const email of existing) {
    const key = email.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(email.trim());
  }
  if (extra && !seen.has(extra)) merged.push(extra);
  return merged;
}
