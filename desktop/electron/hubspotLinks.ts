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

/**
 * Manual portal overrides from plugin settings. Either field may be set on
 * its own; empty/invalid means "resolve it from the account-info API".
 * Values arrive from the renderer, so they are validated here, in main,
 * before they can ride in a URL handed to the browser.
 */
export type HubSpotAccountOverride = {
  portalId?: unknown;
  uiDomain?: unknown;
};

const OBJECT_TYPE_ID: Record<HubSpotLinkKind, string> = {
  contact: "0-1",
  company: "0-2",
  deal: "0-3",
  email: "0-49",
};

const DEFAULT_UI_DOMAIN = "app.hubspot.com";

/**
 * Normalize a user-typed UI domain: strip protocol, path, query, and port
 * ("https://app-eu1.hubspot.com/contacts/123" -> "app-eu1.hubspot.com").
 * "" when empty or not a HubSpot UI host — empty means auto-resolve.
 */
export function normalizeHubSpotUiDomainInput(value: unknown): string {
  if (typeof value !== "string") return "";
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.hubspot\.com$/.test(host) ? host : "";
}

/** Only HubSpot's own UI hosts may ride in a URL we hand to the browser. */
export function sanitizeHubSpotUiDomain(value: unknown): string {
  return normalizeHubSpotUiDomainInput(value) || DEFAULT_UI_DOMAIN;
}

/** A portal id as typed/stored ("1234567") or from account-info; null if unusable. */
export function normalizeHubSpotPortalId(value: unknown): number | null {
  const portalId =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  return Number.isSafeInteger(portalId) && portalId > 0 ? portalId : null;
}

/**
 * The account links should use: a manual portal/domain from settings wins
 * field-by-field over the account-info result, so setting only the portal
 * still inherits the resolved domain (and vice versa). Null only when no
 * portal is known from either source.
 */
export function resolveHubSpotAccount(
  override: HubSpotAccountOverride | null | undefined,
  resolved: HubSpotAccount | null | undefined,
): HubSpotAccount | null {
  const portalId = normalizeHubSpotPortalId(override?.portalId) ?? resolved?.portalId ?? null;
  if (!portalId) return null;
  const uiDomain =
    normalizeHubSpotUiDomainInput(override?.uiDomain) ||
    sanitizeHubSpotUiDomain(resolved?.uiDomain);
  return { portalId, uiDomain };
}

/** Validate an /account-info/v3/details payload; null when unusable. */
export function parseHubSpotAccount(value: unknown): HubSpotAccount | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { portalId?: unknown; uiDomain?: unknown };
  const portalId = normalizeHubSpotPortalId(raw.portalId);
  if (!portalId) return null;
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
export function hubSpotFallbackUrl(
  account?: HubSpotAccount | HubSpotAccountOverride | null,
): string {
  return `https://${sanitizeHubSpotUiDomain(account?.uiDomain)}/`;
}
