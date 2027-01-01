import { useSyncExternalStore } from "react";
import {
  normalizeHubSpotPortalId,
  normalizeHubSpotUiDomainInput,
} from "../electron/hubspotLinks";
import { desktopAPI, type HubSpotRecord } from "./desktopApi";
import { isUiPreviewEnv } from "./uiPreview";

export type HubSpotPrefs = {
  bccAddress: string;
  trackingEnabled: boolean;
  /** Opt-in: show read-only HubSpot email history on contact pages. Default off. */
  historyEnabled: boolean;
  /**
   * Optional manual portal for "Open in HubSpot" links, used when the
   * account-info API cannot resolve it (missing scope). "" = auto.
   * Not a secret — it rides in every HubSpot URL — so it syncs with the
   * other prefs; the token never does.
   */
  portalId: string;
  /** Optional manual UI domain (app-eu1.hubspot.com …). "" = auto. */
  uiDomain: string;
};

export type HubSpotState = HubSpotPrefs & { apiConfigured: boolean };

const STORAGE_KEY = "z8l-hubspot";
const listeners = new Set<() => void>();

const DEFAULTS: HubSpotPrefs = {
  bccAddress: "",
  trackingEnabled: true,
  historyEnabled: false,
  portalId: "",
  uiDomain: "",
};

/** UI preview: compose menu without a private app token. */
const PREVIEW_BCC = "xxxxxxxx@bcc.hubspot.com";

export const HUBSPOT_PREVIEW_SUGGESTIONS: HubSpotRecord[] = [
  { kind: "contact", id: "1", name: "Maya Chen", subtitle: "maya@northline.co" },
  { kind: "company", id: "2", name: "Northline", subtitle: "northline.co" },
  { kind: "deal", id: "3", name: "Q3 offsite", subtitle: "$18,400 · Negotiation" },
];

export const HUBSPOT_PREVIEW_RECORDS: HubSpotRecord[] = [
  ...HUBSPOT_PREVIEW_SUGGESTIONS,
  {
    kind: "contact",
    id: "4",
    name: "Jordan Lee",
    subtitle: "Ops Manager · jordan@northline.co",
    meta: "Ops Manager · Northline",
    detail: "jordan@northline.co",
    lastActivityAt: Date.now() - 172_800_000,
  },
  {
    kind: "deal",
    id: "5",
    name: "Pilot expansion",
    subtitle: "$12,000 · Proposal",
    meta: "$12,000 · Proposal",
    detail: "Close Feb 14, 2027",
    lastActivityAt: Date.now() - 259_200_000,
  },
  {
    kind: "contact",
    id: "6",
    name: "Dana Whitfield",
    subtitle: "Procurement · buyer@umn.edu",
    meta: "Procurement · University of Minnesota",
    detail: "buyer@umn.edu",
    lastActivityAt: Date.now() - 3_600_000,
  },
  {
    kind: "company",
    id: "7",
    name: "University of Minnesota",
    subtitle: "umn.edu",
    meta: "umn.edu · Higher Education",
    detail: "25,000 employees · Minneapolis, MN",
    lastActivityAt: Date.now() - 432_000_000,
  },
  {
    kind: "company",
    id: "9",
    name: "Evolution Parking & Guest Services",
    subtitle: "evolutionpgs.com",
    meta: "evolutionpgs.com · Hospitality",
    detail: "150 employees · Tampa, FL",
    lastActivityAt: Date.now() - 86_400_000,
  },
  {
    kind: "deal",
    id: "8",
    name: "University of Minnesota Twin Cities – PARCS Replacement",
    subtitle: "$1,185,531 · RFP Created",
    meta: "$1,185,531 · RFP Created",
    detail: "Close May 30, 2027",
    lastActivityAt: Date.now() - 1_800_000,
  },
];

export function filterHubSpotPreview(query: string): HubSpotRecord[] {
  const n = query.trim().toLowerCase();
  if (!n) return HUBSPOT_PREVIEW_RECORDS;
  return HUBSPOT_PREVIEW_RECORDS.filter(
    (item) => item.name.toLowerCase().includes(n) || item.subtitle.toLowerCase().includes(n),
  );
}

function looksLikeEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function load(): HubSpotPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return isUiPreviewEnv() ? { ...DEFAULTS, bccAddress: PREVIEW_BCC } : { ...DEFAULTS };
    }
    const parsed = JSON.parse(raw) as Partial<HubSpotPrefs>;
    const next = {
      bccAddress: typeof parsed.bccAddress === "string" ? parsed.bccAddress : DEFAULTS.bccAddress,
      trackingEnabled:
        typeof parsed.trackingEnabled === "boolean" ? parsed.trackingEnabled : DEFAULTS.trackingEnabled,
      historyEnabled: parsed.historyEnabled === true,
      portalId: normalizeHubSpotPortalId(parsed.portalId)?.toString() ?? "",
      uiDomain: normalizeHubSpotUiDomainInput(parsed.uiDomain),
    };
    if (isUiPreviewEnv() && !looksLikeEmail(next.bccAddress.trim())) {
      return { ...next, bccAddress: PREVIEW_BCC };
    }
    return next;
  } catch {
    return isUiPreviewEnv() ? { ...DEFAULTS, bccAddress: PREVIEW_BCC } : { ...DEFAULTS };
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

/** Re-read HubSpot options after a remote settings apply. */
export function reloadHubSpot() {
  prefs = load();
  emit();
}

export function setHubSpot(next: HubSpotPrefs | ((prev: HubSpotPrefs) => HubSpotPrefs)) {
  prefs = typeof next === "function" ? next(prefs) : next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    // Settings sync watches z8l-hubspot. The token stays in hubspot-token.bin.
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

export function setHubSpotHistoryEnabled(historyEnabled: boolean) {
  setHubSpot((prev) => ({ ...prev, historyEnabled }));
}

/** Manual portal override; stored normalized, "" clears back to auto. */
export function setHubSpotPortalId(portalId: string) {
  setHubSpot((prev) => ({
    ...prev,
    portalId: normalizeHubSpotPortalId(portalId)?.toString() ?? "",
  }));
}

/** Manual UI-domain override; stored normalized, "" clears back to auto. */
export function setHubSpotUiDomain(uiDomain: string) {
  setHubSpot((prev) => ({ ...prev, uiDomain: normalizeHubSpotUiDomainInput(uiDomain) }));
}

export function hubspotAddressConfigured(address = prefs.bccAddress) {
  return looksLikeEmail(address.trim());
}

export { isHubSpotLoggingBccEmail } from "./hubspotBccEmail";

export function hubspotApiConfigured() {
  return apiConfigured;
}

export function setHubSpotApiConfigured(value: boolean) {
  if (apiConfigured === value) return;
  apiConfigured = value;
  emit();
}

export function refreshHubSpotApi() {
  if (isUiPreviewEnv()) {
    setHubSpotApiConfigured(sessionStorage.getItem("z8l-hubspot-preview-api") !== "off");
    return;
  }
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
