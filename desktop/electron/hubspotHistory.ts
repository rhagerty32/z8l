import { timedFetch } from "./fetchTimeout.js";
import {
  capBody,
  finishCrmHistory,
  htmlToText,
  parseTimestamp,
  splitAddresses,
  type CrmEmail,
} from "./crmHistory.js";

const BASE = "https://api.hubapi.com";

type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchImpl = (input, init) => timedFetch(input, init);

async function hubJson<T>(
  token: string,
  path: string,
  init: RequestInit,
  fetchImpl: FetchImpl,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetchImpl(`${BASE}${path}`, { ...init, headers });
  if (res.status === 401) {
    throw new Error("HubSpot token was rejected. Check the private app token.");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = body.trim() || `HubSpot request failed (${res.status}).`;
    try {
      const parsed = JSON.parse(body) as { message?: string };
      if (parsed.message) message = parsed.message;
    } catch {
      /* keep raw body */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

const EMAIL_HISTORY_PROPERTIES = [
  "hs_timestamp",
  "hs_email_direction",
  "hs_email_subject",
  "hs_email_text",
  "hs_email_html",
  "hs_email_headers",
  "hs_email_from_email",
  "hs_email_to_email",
  "hs_email_cc_email",
  "hs_email_bcc_email",
  "hubspot_owner_id",
  "hs_attachment_ids",
];

type EmailHeaders = {
  from?: { email?: string };
  to?: { email?: string }[];
  cc?: { email?: string }[];
};

function headerAddresses(list: { email?: string }[] | undefined): string[] {
  return (list ?? []).map((item) => item.email ?? "").filter(Boolean);
}

/** Map one HubSpot email engagement's properties to the shared CRM shape. */
export function hubSpotEmailFromProperties(
  id: string,
  props: Record<string, string | null> | undefined,
): CrmEmail {
  const html = capBody(props?.hs_email_html ?? "");
  let text = capBody(props?.hs_email_text ?? "");
  if (!text && html) text = capBody(htmlToText(html));
  let headers: EmailHeaders = {};
  try {
    headers = JSON.parse(props?.hs_email_headers ?? "{}") as EmailHeaders;
  } catch {
    /* headers are best-effort */
  }
  const directionRaw = (props?.hs_email_direction ?? "").toUpperCase();
  const attachmentIds = (props?.hs_attachment_ids ?? "").split(";").filter(Boolean);
  const to = splitAddresses(props?.hs_email_to_email);
  const cc = splitAddresses(props?.hs_email_cc_email);
  return {
    source: "hubspot",
    id,
    subject: props?.hs_email_subject ?? "",
    text,
    html,
    direction:
      directionRaw === "INCOMING_EMAIL"
        ? "inbound"
        : directionRaw === "OUTGOING_EMAIL" || directionRaw === "FORWARDED_EMAIL"
          ? "outbound"
          : "",
    from: props?.hs_email_from_email || headers.from?.email || "",
    to: to.length ? to : headerAddresses(headers.to),
    cc: cc.length ? cc : headerAddresses(headers.cc),
    timestamp: parseTimestamp(props?.hs_timestamp),
    // Without sales-email-read HubSpot returns the engagement with the body
    // withheld rather than erroring; surface that instead of a blank email.
    redacted: !text && !html,
    attachmentCount: attachmentIds.length,
  };
}

type SearchHit = { id: string; properties?: Record<string, string | null> };

export type HubSpotRecordKind = "contact" | "company" | "deal";
const RECORD_PLURAL: Record<HubSpotRecordKind, string> = {
  contact: "contacts",
  company: "companies",
  deal: "deals",
};

async function associatedEmailIds(
  token: string,
  fromPlural: string,
  id: string,
  fetchImpl: FetchImpl,
): Promise<string[]> {
  const associations = await hubJson<{ results?: { toObjectId: number | string }[] }>(
    token,
    `/crm/v4/objects/${fromPlural}/${encodeURIComponent(id)}/associations/emails?limit=100`,
    {},
    fetchImpl,
  );
  return [...new Set((associations.results ?? []).map((row) => String(row.toObjectId)))];
}

async function batchReadEmails(
  token: string,
  ids: string[],
  fetchImpl: FetchImpl,
): Promise<CrmEmail[]> {
  const unique = [...new Set(ids)];
  const emails: CrmEmail[] = [];
  // Batch read caps at 100 inputs.
  for (let i = 0; i < unique.length; i += 100) {
    const batch = await hubJson<{ results?: SearchHit[] }>(
      token,
      "/crm/v3/objects/emails/batch/read",
      {
        method: "POST",
        body: JSON.stringify({
          properties: EMAIL_HISTORY_PROPERTIES,
          inputs: unique.slice(i, i + 100).map((id) => ({ id })),
        }),
      },
      fetchImpl,
    );
    for (const hit of batch.results ?? []) {
      emails.push(hubSpotEmailFromProperties(hit.id, hit.properties));
    }
  }
  return finishCrmHistory(emails);
}

/** Read-only emails associated with one HubSpot contact/company/deal. */
export async function hubspotRecordEmailsWithToken(
  kind: HubSpotRecordKind,
  id: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const recordId = id.trim();
  if (!recordId) return [];
  const ids = await associatedEmailIds(token, RECORD_PLURAL[kind], recordId, fetchImpl);
  if (!ids.length) return [];
  return batchReadEmails(token, ids, fetchImpl);
}

/**
 * Read-only full-text search over HubSpot email engagements (subject/body/
 * addresses as HubSpot indexes them). Needs sales-email-read for bodies;
 * without it results still list with redacted bodies.
 */
export async function hubspotSearchEmailsWithToken(
  query: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const found = await hubJson<{ results?: SearchHit[] }>(
    token,
    "/crm/v3/objects/emails/search",
    {
      method: "POST",
      body: JSON.stringify({
        query: q,
        limit: 20,
        properties: EMAIL_HISTORY_PROPERTIES,
        sorts: [{ propertyName: "hs_timestamp", direction: "DESCENDING" }],
      }),
    },
    fetchImpl,
  );
  return finishCrmHistory(
    (found.results ?? []).map((hit) => hubSpotEmailFromProperties(hit.id, hit.properties)),
  );
}

/**
 * The "thread" around one email engagement: every email associated with the
 * same contacts/companies/deals, plus the email itself. HubSpot has no
 * thread object, so association is the honest grouping; re-fetching picks up
 * newer logged mail on those records.
 */
export async function hubspotEmailThreadWithToken(
  emailId: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const id = emailId.trim();
  if (!id) return [];
  const ids = new Set<string>([id]);
  for (const plural of ["contacts", "companies", "deals"]) {
    const associations = await hubJson<{ results?: { toObjectId: number | string }[] }>(
      token,
      `/crm/v4/objects/emails/${encodeURIComponent(id)}/associations/${plural}?limit=20`,
      {},
      fetchImpl,
    ).catch(() => ({ results: [] }));
    for (const row of associations.results ?? []) {
      const related = await associatedEmailIds(token, plural, String(row.toObjectId), fetchImpl).catch(
        () => [] as string[],
      );
      for (const relatedId of related) ids.add(relatedId);
    }
  }
  return batchReadEmails(token, [...ids], fetchImpl);
}

/**
 * Read-only email history for one contact, resolved by exact email.
 * Needs the sales-email-read scope on the private app; without it bodies
 * come back redacted (flagged per email) rather than failing.
 */
export async function hubspotEmailHistoryWithToken(
  email: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const target = email.trim().toLowerCase();
  if (!target) return [];
  const found = await hubJson<{ results?: SearchHit[] }>(
    token,
    "/crm/v3/objects/contacts/search",
    {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: target }] }],
        properties: ["email"],
        limit: 1,
      }),
    },
    fetchImpl,
  );
  const contactId = found.results?.[0]?.id;
  if (!contactId) return [];
  return hubspotRecordEmailsWithToken("contact", contactId, token, fetchImpl);
}
