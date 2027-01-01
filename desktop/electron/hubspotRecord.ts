import { timedFetch } from "./fetchTimeout.js";
import { capBody, htmlToText, parseTimestamp } from "./crmHistory.js";
import type { HubSpotRecordKind } from "./hubspotHistory.js";

/**
 * Read-only HubSpot record detail for the HubSpot page (#140): curated
 * properties, associations, and the activity timeline (notes / calls /
 * meetings / tasks) for one contact, company, or deal.
 *
 * Built for an all-read private-app token. Every section degrades on its
 * own: a missing scope yields an empty section plus a warning naming the
 * scope, never a failed page. Nothing here writes to HubSpot.
 */

const BASE = "https://api.hubapi.com";

type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;
const defaultFetch: FetchImpl = (input, init) => timedFetch(input, init);

export type HubSpotDetailProperty = { label: string; value: string };

export type HubSpotDetailAssociation = {
  kind: HubSpotRecordKind | "ticket";
  id: string;
  name: string;
  subtitle: string;
};

export type HubSpotDetailActivity = {
  id: string;
  type: "note" | "call" | "meeting" | "task";
  timestamp: number;
  title: string;
  body: string;
};

export type HubSpotRecordDetail = {
  kind: HubSpotRecordKind;
  id: string;
  title: string;
  subtitle: string;
  properties: HubSpotDetailProperty[];
  associations: HubSpotDetailAssociation[];
  activities: HubSpotDetailActivity[];
  warnings: string[];
};

const PLURAL: Record<HubSpotRecordKind, string> = {
  contact: "contacts",
  company: "companies",
  deal: "deals",
};

type PropSpec = { key: string; label: string; format?: "date" | "money" | "number" | "percent" | "owner" | "stage" | "pipeline" };

const PROPERTY_SPECS: Record<HubSpotRecordKind, PropSpec[]> = {
  contact: [
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
    { key: "mobilephone", label: "Mobile" },
    { key: "jobtitle", label: "Job title" },
    { key: "company", label: "Company" },
    { key: "website", label: "Website" },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "country", label: "Country" },
    { key: "lifecyclestage", label: "Lifecycle stage" },
    { key: "hs_lead_status", label: "Lead status" },
    { key: "hubspot_owner_id", label: "Owner", format: "owner" },
    { key: "notes_last_contacted", label: "Last contacted", format: "date" },
    { key: "hs_last_activity_date", label: "Last activity", format: "date" },
    { key: "createdate", label: "Created", format: "date" },
    { key: "lastmodifieddate", label: "Last modified", format: "date" },
  ],
  company: [
    { key: "domain", label: "Domain" },
    { key: "website", label: "Website" },
    { key: "phone", label: "Phone" },
    { key: "industry", label: "Industry" },
    { key: "type", label: "Type" },
    { key: "numberofemployees", label: "Employees", format: "number" },
    { key: "annualrevenue", label: "Annual revenue", format: "money" },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "country", label: "Country" },
    { key: "lifecyclestage", label: "Lifecycle stage" },
    { key: "hubspot_owner_id", label: "Owner", format: "owner" },
    { key: "notes_last_contacted", label: "Last contacted", format: "date" },
    { key: "createdate", label: "Created", format: "date" },
    { key: "lastmodifieddate", label: "Last modified", format: "date" },
    { key: "description", label: "Description" },
  ],
  deal: [
    { key: "amount", label: "Amount", format: "money" },
    { key: "dealstage", label: "Stage", format: "stage" },
    { key: "pipeline", label: "Pipeline", format: "pipeline" },
    { key: "hs_deal_stage_probability", label: "Close probability", format: "percent" },
    { key: "closedate", label: "Close date", format: "date" },
    { key: "dealtype", label: "Deal type" },
    { key: "hubspot_owner_id", label: "Owner", format: "owner" },
    { key: "notes_last_contacted", label: "Last contacted", format: "date" },
    { key: "createdate", label: "Created", format: "date" },
    { key: "lastmodifieddate", label: "Last modified", format: "date" },
    { key: "description", label: "Description" },
  ],
};

const TITLE_KEYS: Record<HubSpotRecordKind, string[]> = {
  contact: ["firstname", "lastname", "email"],
  company: ["name", "domain"],
  deal: ["dealname"],
};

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
  if (res.status === 401) throw new Error("HubSpot token was rejected. Check the private app token.");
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

type ObjectHit = { id: string; properties?: Record<string, string | null> };

function formatValue(spec: PropSpec, raw: string): string {
  if (spec.format === "date") {
    const ts = parseTimestamp(raw);
    return ts ? new Date(ts).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : raw;
  }
  if (spec.format === "money") {
    const n = Number(raw);
    return Number.isFinite(n)
      ? n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 })
      : raw;
  }
  if (spec.format === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n.toLocaleString() : raw;
  }
  if (spec.format === "percent") {
    const n = Number(raw);
    return Number.isFinite(n) ? `${Math.round(n <= 1 ? n * 100 : n)}%` : raw;
  }
  return raw;
}

async function resolveOwner(token: string, ownerId: string, fetchImpl: FetchImpl): Promise<string | null> {
  const owner = await hubJson<{ firstName?: string; lastName?: string; email?: string }>(
    token,
    `/crm/v3/owners/${encodeURIComponent(ownerId)}`,
    {},
    fetchImpl,
  ).catch(() => null);
  if (!owner) return null;
  return `${owner.firstName ?? ""} ${owner.lastName ?? ""}`.trim() || owner.email || null;
}

async function resolveDealLabels(
  token: string,
  pipelineId: string,
  stageId: string,
  fetchImpl: FetchImpl,
): Promise<{ pipeline: string | null; stage: string | null }> {
  const data = await hubJson<{
    results?: { id: string; label: string; stages?: { id: string; label: string }[] }[];
  }>(token, "/crm/v3/pipelines/deals", {}, fetchImpl).catch(() => null);
  const pipeline = data?.results?.find((p) => p.id === pipelineId);
  return {
    pipeline: pipeline?.label ?? null,
    stage: pipeline?.stages?.find((s) => s.id === stageId)?.label ?? null,
  };
}

const ASSOCIATION_TARGETS: { kind: HubSpotDetailAssociation["kind"]; plural: string; properties: string[] }[] = [
  { kind: "contact", plural: "contacts", properties: ["firstname", "lastname", "email", "jobtitle"] },
  { kind: "company", plural: "companies", properties: ["name", "domain"] },
  { kind: "deal", plural: "deals", properties: ["dealname", "dealstage", "amount"] },
  { kind: "ticket", plural: "tickets", properties: ["subject", "hs_pipeline_stage"] },
];

function associationName(kind: HubSpotDetailAssociation["kind"], hit: ObjectHit): { name: string; subtitle: string } {
  const p = hit.properties ?? {};
  if (kind === "contact") {
    const name = `${p.firstname ?? ""} ${p.lastname ?? ""}`.trim() || p.email || hit.id;
    return { name, subtitle: [p.jobtitle, p.email].filter(Boolean).join(" · ") };
  }
  if (kind === "company") return { name: p.name || hit.id, subtitle: p.domain ?? "" };
  if (kind === "deal") {
    const amount = p.amount ? formatValue({ key: "amount", label: "Amount", format: "money" }, p.amount) : "";
    return { name: p.dealname || hit.id, subtitle: [amount, p.dealstage].filter(Boolean).join(" · ") };
  }
  return { name: p.subject || hit.id, subtitle: p.hs_pipeline_stage ?? "" };
}

async function fetchAssociations(
  token: string,
  kind: HubSpotRecordKind,
  id: string,
  fetchImpl: FetchImpl,
  warnings: string[],
): Promise<HubSpotDetailAssociation[]> {
  const out: HubSpotDetailAssociation[] = [];
  await Promise.all(
    ASSOCIATION_TARGETS.filter((target) => target.kind !== kind).map(async (target) => {
      try {
        const assoc = await hubJson<{ results?: { toObjectId: number | string }[] }>(
          token,
          `/crm/v4/objects/${PLURAL[kind]}/${encodeURIComponent(id)}/associations/${target.plural}?limit=20`,
          {},
          fetchImpl,
        );
        const ids = [...new Set((assoc.results ?? []).map((row) => String(row.toObjectId)))].slice(0, 20);
        if (!ids.length) return;
        const batch = await hubJson<{ results?: ObjectHit[] }>(
          token,
          `/crm/v3/objects/${target.plural}/batch/read`,
          {
            method: "POST",
            body: JSON.stringify({ properties: target.properties, inputs: ids.map((inputId) => ({ id: inputId })) }),
          },
          fetchImpl,
        );
        for (const hit of batch.results ?? []) {
          out.push({ kind: target.kind, id: hit.id, ...associationName(target.kind, hit) });
        }
      } catch {
        warnings.push(`Couldn’t load associated ${target.plural} — check the token’s ${target.plural} read scope.`);
      }
    }),
  );
  const order = { contact: 0, company: 1, deal: 2, ticket: 3 } as const;
  return out.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
}

const ACTIVITY_SPECS: {
  type: HubSpotDetailActivity["type"];
  plural: string;
  properties: string[];
  map: (hit: ObjectHit) => Omit<HubSpotDetailActivity, "id" | "type">;
}[] = [
  {
    type: "note",
    plural: "notes",
    properties: ["hs_timestamp", "hs_note_body"],
    map: (hit) => ({
      timestamp: parseTimestamp(hit.properties?.hs_timestamp),
      title: "Note",
      body: capBody(htmlToText(hit.properties?.hs_note_body ?? "")),
    }),
  },
  {
    type: "call",
    plural: "calls",
    properties: ["hs_timestamp", "hs_call_title", "hs_call_body", "hs_call_direction", "hs_call_duration", "hs_call_status"],
    map: (hit) => {
      const p = hit.properties ?? {};
      const minutes = p.hs_call_duration ? Math.round(Number(p.hs_call_duration) / 60000) : 0;
      const meta = [p.hs_call_direction, p.hs_call_status, minutes ? `${minutes} min` : ""].filter(Boolean).join(" · ");
      return {
        timestamp: parseTimestamp(p.hs_timestamp),
        title: p.hs_call_title || (meta ? `Call · ${meta}` : "Call"),
        body: capBody(htmlToText(p.hs_call_body ?? "")),
      };
    },
  },
  {
    type: "meeting",
    plural: "meetings",
    properties: ["hs_timestamp", "hs_meeting_title", "hs_meeting_body", "hs_meeting_start_time", "hs_meeting_outcome"],
    map: (hit) => {
      const p = hit.properties ?? {};
      return {
        timestamp: parseTimestamp(p.hs_meeting_start_time) || parseTimestamp(p.hs_timestamp),
        title: p.hs_meeting_title || "Meeting",
        body: capBody(htmlToText(p.hs_meeting_body ?? "")),
      };
    },
  },
  {
    type: "task",
    plural: "tasks",
    properties: ["hs_timestamp", "hs_task_subject", "hs_task_body", "hs_task_status", "hs_task_type"],
    map: (hit) => {
      const p = hit.properties ?? {};
      const meta = [p.hs_task_type, p.hs_task_status].filter(Boolean).join(" · ");
      return {
        timestamp: parseTimestamp(p.hs_timestamp),
        title: p.hs_task_subject || (meta ? `Task · ${meta}` : "Task"),
        body: capBody(htmlToText(p.hs_task_body ?? "")),
      };
    },
  },
];

async function fetchActivities(
  token: string,
  kind: HubSpotRecordKind,
  id: string,
  fetchImpl: FetchImpl,
  warnings: string[],
): Promise<HubSpotDetailActivity[]> {
  const out: HubSpotDetailActivity[] = [];
  await Promise.all(
    ACTIVITY_SPECS.map(async (spec) => {
      try {
        const assoc = await hubJson<{ results?: { toObjectId: number | string }[] }>(
          token,
          `/crm/v4/objects/${PLURAL[kind]}/${encodeURIComponent(id)}/associations/${spec.plural}?limit=50`,
          {},
          fetchImpl,
        );
        const ids = [...new Set((assoc.results ?? []).map((row) => String(row.toObjectId)))].slice(0, 50);
        if (!ids.length) return;
        const batch = await hubJson<{ results?: ObjectHit[] }>(
          token,
          `/crm/v3/objects/${spec.plural}/batch/read`,
          {
            method: "POST",
            body: JSON.stringify({ properties: spec.properties, inputs: ids.map((inputId) => ({ id: inputId })) }),
          },
          fetchImpl,
        );
        for (const hit of batch.results ?? []) {
          out.push({ id: hit.id, type: spec.type, ...spec.map(hit) });
        }
      } catch {
        warnings.push(`Couldn’t load ${spec.plural} — check the token’s engagement read scopes.`);
      }
    }),
  );
  return out.sort((a, b) => b.timestamp - a.timestamp).slice(0, 50);
}

/** Read-only detail for one HubSpot contact/company/deal. */
export async function hubspotRecordDetailWithToken(
  kind: HubSpotRecordKind,
  id: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<HubSpotRecordDetail> {
  const recordId = id.trim();
  const specs = PROPERTY_SPECS[kind];
  const propertyKeys = [...new Set([...TITLE_KEYS[kind], ...specs.map((spec) => spec.key)])];
  const record = await hubJson<ObjectHit>(
    token,
    `/crm/v3/objects/${PLURAL[kind]}/${encodeURIComponent(recordId)}?properties=${propertyKeys.join(",")}`,
    {},
    fetchImpl,
  );
  const props = record.properties ?? {};
  const warnings: string[] = [];

  const [associations, activities] = await Promise.all([
    fetchAssociations(token, kind, recordId, fetchImpl, warnings),
    fetchActivities(token, kind, recordId, fetchImpl, warnings),
  ]);

  let ownerName: string | null = null;
  if (props.hubspot_owner_id) {
    ownerName = await resolveOwner(token, props.hubspot_owner_id, fetchImpl);
    if (!ownerName) warnings.push("Couldn’t resolve the owner name — check the crm.objects.owners.read scope.");
  }
  let dealLabels = { pipeline: null as string | null, stage: null as string | null };
  if (kind === "deal" && (props.pipeline || props.dealstage)) {
    dealLabels = await resolveDealLabels(token, props.pipeline ?? "", props.dealstage ?? "", fetchImpl);
  }

  const properties: HubSpotDetailProperty[] = [];
  for (const spec of specs) {
    const raw = props[spec.key]?.trim();
    if (!raw) continue;
    let value = formatValue(spec, raw);
    if (spec.format === "owner" && ownerName) value = ownerName;
    if (spec.format === "stage" && dealLabels.stage) value = dealLabels.stage;
    if (spec.format === "pipeline" && dealLabels.pipeline) value = dealLabels.pipeline;
    properties.push({ label: spec.label, value });
  }

  const title =
    kind === "contact"
      ? `${props.firstname ?? ""} ${props.lastname ?? ""}`.trim() || props.email || recordId
      : kind === "company"
        ? props.name || recordId
        : props.dealname || recordId;
  const subtitle =
    kind === "contact"
      ? [props.jobtitle, props.email].filter(Boolean).join(" · ")
      : kind === "company"
        ? props.domain ?? ""
        : [dealLabels.stage ?? props.dealstage, props.amount ? formatValue({ key: "amount", label: "Amount", format: "money" }, props.amount) : ""]
            .filter(Boolean)
            .join(" · ");

  return { kind, id: recordId, title, subtitle, properties, associations, activities, warnings };
}
