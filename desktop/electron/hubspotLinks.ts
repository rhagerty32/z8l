/**
 * HubSpot web URLs for CRM records and logged email (#140).
 *
 * Pure and shared: the main process resolves the portal (account-info API)
 * and, for email engagements, the associated record; the renderer only
 * needs the fallback and the UI-preview fixture. Record URLs follow
 * HubSpot's documented shape:
 *   https://{uiDomain}/contacts/{portalId}/record/{objectTypeId}/{recordId}
 * with object type ids contact 0-1, company 0-2, deal 0-3, email 0-49.
 * uiDomain matters: EU/NA2 portals live on app-eu1/app-na2.hubspot.com and
 * app.hubspot.com does not reliably redirect to them.
 */

export type HubSpotLinkKind = "contact" | "company" | "deal" | "email";

export type HubSpotAccount = {
  portalId: number;
  uiDomain: string;
};

const OBJECT_TYPE_ID: Record<HubSpotLinkKind, string> = {
  contact: "0-1",
  company: "0-2",
  deal: "0-3",
  email: "0-49",
};

const DEFAULT_UI_DOMAIN = "app.hubspot.com";

/** Only HubSpot's own UI hosts may ride in a URL we hand to the browser. */
export function sanitizeHubSpotUiDomain(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_UI_DOMAIN;
  const host = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.hubspot\.com$/.test(host) ? host : DEFAULT_UI_DOMAIN;
}

/** Validate an /account-info/v3/details payload; null when unusable. */
export function parseHubSpotAccount(value: unknown): HubSpotAccount | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { portalId?: unknown; uiDomain?: unknown };
  const portalId =
    typeof raw.portalId === "number"
      ? raw.portalId
      : typeof raw.portalId === "string"
        ? Number(raw.portalId)
        : NaN;
  if (!Number.isSafeInteger(portalId) || portalId <= 0) return null;
  return { portalId, uiDomain: sanitizeHubSpotUiDomain(raw.uiDomain) };
}

/**
 * Record URL, or null without a portal / record id. `engagementId` deep
 * links a logged email on an associated record's timeline (HubSpot's own
 * "copy link" shape); an unknown engagement id still lands on the record.
 */
export function hubSpotRecordUrl(
  account: HubSpotAccount | null | undefined,
  kind: HubSpotLinkKind,
  id: string,
  engagementId?: string,
): string | null {
  const recordId = String(id ?? "").trim();
  if (!account || !recordId) return null;
  const base =
    `https://${sanitizeHubSpotUiDomain(account.uiDomain)}` +
    `/contacts/${account.portalId}/record/${OBJECT_TYPE_ID[kind]}/${encodeURIComponent(recordId)}`;
  const engagement = String(engagementId ?? "").trim();
  return engagement && kind !== "email"
    ? `${base}?engagementId=${encodeURIComponent(engagement)}`
    : base;
}

/**
 * Best supported link when the portal is unknown (account-info denied or
 * offline): HubSpot's root, which routes a signed-in browser to its portal.
 */
export function hubSpotFallbackUrl(account?: HubSpotAccount | null): string {
  return `https://${sanitizeHubSpotUiDomain(account?.uiDomain)}/`;
}
