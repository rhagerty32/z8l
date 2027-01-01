import { hubspotTokenStore } from "./hubspotToken.js";
import { timedFetch } from "./fetchTimeout.js";
import { hubSpotEmailLogProperties } from "./hubspotEmailLog.js";
import type { CrmEmail } from "./crmHistory.js";
import { hubspotRecordDetailWithToken, type HubSpotRecordDetail } from "./hubspotRecord.js";
import {
  hubspotAttachmentWithToken,
  hubspotEmailHistoryWithToken,
  hubspotEmailThreadWithToken,
  hubspotRecordEmailsWithToken,
  hubspotSearchEmailsWithToken,
  type HubSpotAttachmentResult,
} from "./hubspotHistory.js";
import {
  hubSpotFallbackUrl,
  hubSpotRecordUrl,
  normalizeHubSpotPortalId,
  normalizeHubSpotUiDomainInput,
  parseHubSpotAccount,
  resolveHubSpotAccount,
  type HubSpotAccount,
  type HubSpotAccountOverride,
  type HubSpotLinkKind,
} from "./hubspotLinks.js";

export type { CrmEmail, HubSpotRecordDetail };

export type HubSpotKind = "contact" | "company" | "deal";

export type HubSpotRecord = {
  kind: HubSpotKind;
  id: string;
  name: string;
  subtitle: string;
};

export type HubSpotLogPayload = {
  subject: string;
  text: string;
  html?: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  associations: { kind: HubSpotKind; id: string }[];
};

const BASE = "https://api.hubapi.com";

const EMAIL_ASSOC: Record<HubSpotKind, number> = {
  contact: 198,
  company: 186,
  deal: 210,
};

class HubSpotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HubSpotError";
  }
}

async function hubFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = hubspotTokenStore.load();
  if (!token) throw new HubSpotError("Add a HubSpot private app token in Settings → HubSpot.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await timedFetch(`${BASE}${path}`, { ...init, headers });
  if (res.status === 401) throw new HubSpotError("HubSpot token was rejected. Check the private app token.");
  return res;
}

async function hubJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await hubFetch(path, init);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = body.trim() || `HubSpot request failed (${res.status}).`;
    try {
      const parsed = JSON.parse(body) as { message?: string };
      if (parsed.message) message = parsed.message;
    } catch {
      /* keep raw body */
    }
    throw new HubSpotError(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

type SearchHit = {
  id: string;
  properties?: Record<string, string | null>;
};

function contactName(props: Record<string, string | null> | undefined, fallback: string) {
  const name = `${props?.firstname ?? ""} ${props?.lastname ?? ""}`.trim();
  return name || props?.email || fallback;
}

function asContact(hit: SearchHit): HubSpotRecord {
  return {
    kind: "contact",
    id: hit.id,
    name: contactName(hit.properties, hit.id),
    subtitle: hit.properties?.email ?? "",
  };
}

function asCompany(hit: SearchHit): HubSpotRecord {
  return {
    kind: "company",
    id: hit.id,
    name: hit.properties?.name || hit.id,
    subtitle: hit.properties?.domain ?? "",
  };
}

function asDeal(hit: SearchHit): HubSpotRecord {
  return {
    kind: "deal",
    id: hit.id,
    name: hit.properties?.dealname || hit.id,
    subtitle: hit.properties?.dealstage ?? "",
  };
}

export async function verifyHubSpotToken(token: string): Promise<void> {
  const previous = hubspotTokenStore.load();
  hubspotTokenStore.save(token);
  try {
    const res = await hubFetch("/crm/v3/objects/contacts?limit=1&properties=email");
    if (!res.ok) {
      hubspotTokenStore.save(previous ?? "");
      throw new HubSpotError("HubSpot token was rejected. Check scopes on the private app.");
    }
  } catch (error) {
    hubspotTokenStore.save(previous ?? "");
    throw error;
  }
}

export function hubspotConfigured(): boolean {
  return hubspotTokenStore.configured();
}

export async function searchHubSpot(query: string): Promise<HubSpotRecord[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  // A missing/undecryptable token must read as an error, not "no matches":
  // the per-object catches below would otherwise swallow it into [].
  if (!hubspotTokenStore.load()) {
    throw new HubSpotError(
      "HubSpot token could not be loaded. Re-save it in Settings → HubSpot (dev builds must launch through LaunchServices for keychain access).",
    );
  }
  const body = (properties: string[]) =>
    JSON.stringify({ query: q, limit: 6, properties });
  const [contacts, companies, deals] = await Promise.all([
    hubJson<{ results?: SearchHit[] }>("/crm/v3/objects/contacts/search", {
      method: "POST",
      body: body(["email", "firstname", "lastname"]),
    }).catch(() => ({ results: [] })),
    hubJson<{ results?: SearchHit[] }>("/crm/v3/objects/companies/search", {
      method: "POST",
      body: body(["name", "domain"]),
    }).catch(() => ({ results: [] })),
    hubJson<{ results?: SearchHit[] }>("/crm/v3/objects/deals/search", {
      method: "POST",
      body: body(["dealname", "dealstage"]),
    }).catch(() => ({ results: [] })),
  ]);
  return [
    ...(contacts.results ?? []).map(asContact),
    ...(companies.results ?? []).map(asCompany),
    ...(deals.results ?? []).map(asDeal),
  ];
}

async function associatedIds(fromKind: string, id: string, toKind: string): Promise<string[]> {
  const res = await hubJson<{ results?: { toObjectId: number | string }[] }>(
    `/crm/v4/objects/${fromKind}/${id}/associations/${toKind}`,
  ).catch(() => ({ results: [] }));
  return (res.results ?? []).map((row) => String(row.toObjectId));
}

async function fetchByIds(kind: HubSpotKind, ids: string[]): Promise<HubSpotRecord[]> {
  const unique = [...new Set(ids)].slice(0, 8);
  if (!unique.length) return [];
  const properties =
    kind === "contact"
      ? ["email", "firstname", "lastname"]
      : kind === "company"
        ? ["name", "domain"]
        : ["dealname", "dealstage"];
  const path =
    kind === "contact"
      ? "/crm/v3/objects/contacts/batch/read"
      : kind === "company"
        ? "/crm/v3/objects/companies/batch/read"
        : "/crm/v3/objects/deals/batch/read";
  const payload = await hubJson<{ results?: SearchHit[] }>(path, {
    method: "POST",
    body: JSON.stringify({ properties, inputs: unique.map((id) => ({ id })) }),
  }).catch(() => ({ results: [] }));
  const map = kind === "contact" ? asContact : kind === "company" ? asCompany : asDeal;
  return (payload.results ?? []).map(map);
}

export async function suggestHubSpot(emails: string[]): Promise<HubSpotRecord[]> {
  const unique = [
    ...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean)),
  ].slice(0, 8);
  if (!unique.length) return [];
  const contacts: HubSpotRecord[] = [];
  for (const email of unique) {
    const found = await hubJson<{ results?: SearchHit[] }>("/crm/v3/objects/contacts/search", {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [
          { filters: [{ propertyName: "email", operator: "EQ", value: email }] },
        ],
        properties: ["email", "firstname", "lastname"],
        limit: 1,
      }),
    }).catch(() => ({ results: [] }));
    const hit = found.results?.[0];
    if (hit) contacts.push(asContact(hit));
  }
  const companyIds: string[] = [];
  const dealIds: string[] = [];
  for (const contact of contacts) {
    const [companies, deals] = await Promise.all([
      associatedIds("contacts", contact.id, "companies"),
      associatedIds("contacts", contact.id, "deals"),
    ]);
    companyIds.push(...companies);
    dealIds.push(...deals);
  }
  const [companies, deals] = await Promise.all([
    fetchByIds("company", companyIds),
    fetchByIds("deal", dealIds),
  ]);
  const seen = new Set<string>();
  const out: HubSpotRecord[] = [];
  for (const record of [...contacts, ...companies, ...deals]) {
    const key = `${record.kind}:${record.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(record);
  }
  return out;
}

export async function logHubSpotEmail(payload: HubSpotLogPayload): Promise<void> {
  if (!payload.associations.length) return;
  await hubJson("/crm/v3/objects/emails", {
    method: "POST",
    body: JSON.stringify({
      properties: hubSpotEmailLogProperties(payload),
      associations: payload.associations.map((item) => ({
        to: { id: item.id },
        types: [
          {
            associationCategory: "HUBSPOT_DEFINED",
            associationTypeId: EMAIL_ASSOC[item.kind],
          },
        ],
      })),
    }),
  });
}


function historyToken(): string {
  const token = hubspotTokenStore.load();
  if (!token) throw new HubSpotError("Add a HubSpot private app token in Settings \u2192 HubSpot.");
  return token;
}

/** Read-only HubSpot email history for a contact (see hubspotHistory.ts). */
export async function hubspotEmailHistory(email: string): Promise<CrmEmail[]> {
  return hubspotEmailHistoryWithToken(email, historyToken());
}

/** Read-only emails associated with one contact/company/deal. */
export async function hubspotRecordEmails(kind: HubSpotKind, id: string): Promise<CrmEmail[]> {
  return hubspotRecordEmailsWithToken(kind, id, historyToken());
}

/** Read-only search over HubSpot email engagements. */
export async function hubspotSearchEmails(query: string): Promise<CrmEmail[]> {
  return hubspotSearchEmailsWithToken(query, historyToken());
}

/** Read-only thread around one email: mail on its associated records. */
export async function hubspotEmailThread(emailId: string): Promise<CrmEmail[]> {
  return hubspotEmailThreadWithToken(emailId, historyToken());
}

/** Read-only record detail: properties, associations, activities. */
export async function hubspotRecordDetail(kind: HubSpotKind, id: string): Promise<HubSpotRecordDetail> {
  return hubspotRecordDetailWithToken(kind, id, historyToken());
}

/** Attachment bytes via a fresh signed URL (files.read + files.ui_hidden.read). */
export async function hubspotFetchAttachment(fileId: string): Promise<HubSpotAttachmentResult> {
  return hubspotAttachmentWithToken(fileId, historyToken());
}

/* Portal identity for "Open in HubSpot" links. Fetched once per token from
   the account-info API (portalId + uiDomain); a token without that scope
   degrades to the HubSpot root link instead of failing the menu action.
   Keyed by a token hash so swapping tokens never reuses the old portal. */
let accountCache: { tokenHash: number; account: Promise<HubSpotAccount | null> } | null = null;

function tokenHash(token: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function hubspotAccount(): Promise<HubSpotAccount | null> {
  const token = hubspotTokenStore.load();
  if (!token) return Promise.resolve(null);
  const hash = tokenHash(token);
  if (accountCache?.tokenHash !== hash) {
    accountCache = {
      tokenHash: hash,
      account: hubJson<unknown>("/account-info/v3/details")
        .then(parseHubSpotAccount)
        .catch(() => null),
    };
  }
  return accountCache.account;
}

/**
 * Web URL for one HubSpot record or logged email. Email engagements live
 * on an associated record's timeline, so an email resolves to its deal
 * (else contact, else company) with the engagement deep-linked; with no
 * association it falls back to the email object record, and with no
 * portal to HubSpot's root.
 *
 * A manual portal/domain from plugin settings wins over account-info
 * field-by-field (the escape hatch when the token cannot read
 * account-info); with both set, account-info is not consulted at all.
 */
export async function hubspotOpenUrl(
  kind: HubSpotLinkKind,
  id: string,
  override?: HubSpotAccountOverride,
): Promise<string> {
  const manualComplete =
    normalizeHubSpotPortalId(override?.portalId) !== null &&
    normalizeHubSpotUiDomainInput(override?.uiDomain) !== "";
  const resolved = manualComplete ? null : await hubspotAccount().catch(() => null);
  const account = resolveHubSpotAccount(override, resolved);
  if (!account) return hubSpotFallbackUrl(override);
  if (kind !== "email") {
    return hubSpotRecordUrl(account, kind, id) ?? hubSpotFallbackUrl(account);
  }
  const [deals, contacts, companies] = await Promise.all([
    associatedIds("emails", id, "deals"),
    associatedIds("emails", id, "contacts"),
    associatedIds("emails", id, "companies"),
  ]);
  const host: { kind: HubSpotKind; id: string } | null = deals[0]
    ? { kind: "deal", id: deals[0] }
    : contacts[0]
      ? { kind: "contact", id: contacts[0] }
      : companies[0]
        ? { kind: "company", id: companies[0] }
        : null;
  if (host) {
    return hubSpotRecordUrl(account, host.kind, host.id, id) ?? hubSpotFallbackUrl(account);
  }
  return hubSpotRecordUrl(account, "email", id) ?? hubSpotFallbackUrl(account);
}
