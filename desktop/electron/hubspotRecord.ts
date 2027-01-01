import { queuedHubSpotFetch } from "./crmQuota.js";
import { capBody, parseTimestamp } from "./crmHistory.js";
import { hubspotActivityBodyToMarkdown } from "./hubspotActivityBody.js";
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
const defaultFetch: FetchImpl = (input, init) => queuedHubSpotFetch(input, init);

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
  /** Meeting end, when HubSpot has one. */
  endTimestamp?: number;
  /** Meeting location: a room, an address, or the join URL. */
  location?: string;
  /** Meeting outcome enum ("COMPLETED", "NO_SHOW", …). */
  outcome?: string;
  /** Call/task direction, status, duration — for classification chips. */
  meta?: string;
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

type PropSpec = { key: string; label: string; format?: "date" | "money" | "number" | "percent" | "owner" | "stage" | "pipeline" | "enum" };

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
    { key: "lifecyclestage", label: "Lifecycle stage", format: "enum" },
    { key: "hs_lead_status", label: "Lead status", format: "enum" },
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
    { key: "type", label: "Type", format: "enum" },
    { key: "numberofemployees", label: "Employees", format: "number" },
    { key: "annualrevenue", label: "Annual revenue", format: "money" },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "country", label: "Country" },
    { key: "lifecyclestage", label: "Lifecycle stage", format: "enum" },
    { key: "hubspot_owner_id", label: "Owner", format: "owner" },
    { key: "notes_last_contacted", label: "Last contacted", format: "date" },
    { key: "hs_last_activity_date", label: "Last activity", format: "date" },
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
  if (spec.format === "enum") return enumLabel(raw);
  if (spec.format === "percent") {
    const n = Number(raw);
    return Number.isFinite(n) ? `${Math.round(n <= 1 ? n * 100 : n)}%` : raw;
  }
  return raw;
}

/** HubSpot enum values arrive as "opportunity" / "salesqualifiedlead" / "in_progress". */
const ENUM_LABELS: Record<string, string> = {
  subscriber: "Subscriber",
  lead: "Lead",
  marketingqualifiedlead: "Marketing qualified lead",
  salesqualifiedlead: "Sales qualified lead",
  opportunity: "Opportunity",
  customer: "Customer",
  evangelist: "Evangelist",
  other: "Other",
};

export function enumLabel(raw: string): string {
  const known = ENUM_LABELS[raw.trim().toLowerCase()];
  if (known) return known;
  const spaced = raw.replace(/[_-]+/g, " ").trim();
  if (!spaced || /^\d+$/.test(spaced)) return "";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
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
    const name = `${p.firstname ?? ""} ${p.lastname ?? ""}`.trim() || p.email || "Contact";
    // The email is the name for unnamed contacts; don't repeat it below.
    const subtitle = [p.jobtitle, name === p.email ? "" : p.email].filter(Boolean).join(" · ");
    return { name, subtitle };
  }
  if (kind === "company") {
    const name = p.name || p.domain || "Company";
    return { name, subtitle: name === p.domain ? "" : (p.domain ?? "") };
  }
  if (kind === "deal") {
    const amount = p.amount ? formatValue({ key: "amount", label: "Amount", format: "money" }, p.amount) : "";
    // dealstage here is a raw pipeline-stage id ("4163500784" / "rfp_created"
    // at best) — the amount is the useful subtitle; the resolved stage
    // label lives on the deal's own page.
    return { name: p.dealname || "Deal", subtitle: amount };
  }
  return { name: p.subject || "Ticket", subtitle: enumLabel(p.hs_pipeline_stage ?? "") };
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
      body: capBody(hubspotActivityBodyToMarkdown(hit.properties?.hs_note_body ?? "")),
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
        body: capBody(hubspotActivityBodyToMarkdown(p.hs_call_body ?? "")),
        meta,
      };
    },
  },
  {
    type: "meeting",
    plural: "meetings",
    properties: [
      "hs_timestamp",
      "hs_meeting_title",
      "hs_meeting_body",
      "hs_meeting_start_time",
      "hs_meeting_end_time",
      "hs_meeting_outcome",
      "hs_meeting_location",
      "hs_meeting_external_url",
    ],
    map: (hit) => {
      const p = hit.properties ?? {};
      return {
        // The actual start, never the sync/creation date: hs_timestamp on
        // a future occurrence is when HubSpot logged it (often today),
        // which is how upcoming meetings read as happening today. End is
        // the next-best actual time when start is missing.
        timestamp:
          parseTimestamp(p.hs_meeting_start_time) ||
          parseTimestamp(p.hs_meeting_end_time) ||
          parseTimestamp(p.hs_timestamp),
        endTimestamp: parseTimestamp(p.hs_meeting_end_time) || undefined,
        title: p.hs_meeting_title || "Meeting",
        body: capBody(hubspotActivityBodyToMarkdown(p.hs_meeting_body ?? "")),
        location: p.hs_meeting_external_url || p.hs_meeting_location || undefined,
        outcome: p.hs_meeting_outcome || undefined,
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
        body: capBody(hubspotActivityBodyToMarkdown(p.hs_task_body ?? "")),
        meta,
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
          `/crm/v4/objects/${PLURAL[kind]}/${encodeURIComponent(id)}/associations/${spec.plural}?limit=100`,
          {},
          fetchImpl,
        );
        const ids = [...new Set((assoc.results ?? []).map((row) => String(row.toObjectId)))].slice(0, 100);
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
  return selectActivities(out);
}

/**
 * Cap the timeline at 50 without letting a long future series crowd out
 * recent history (or vice versa): keep the soonest upcoming occurrences
 * (up to 20) plus the most recent past, filling any leftover room with
 * more upcoming. Returned newest-first; the renderer re-groups.
 */
export function selectActivities(
  activities: HubSpotDetailActivity[],
  now = Date.now(),
  cap = 50,
): HubSpotDetailActivity[] {
  if (activities.length <= cap) {
    return [...activities].sort((a, b) => b.timestamp - a.timestamp);
  }
  const upcoming = activities
    .filter((a) => a.timestamp > now)
    .sort((a, b) => a.timestamp - b.timestamp);
  const past = activities
    .filter((a) => a.timestamp <= now)
    .sort((a, b) => b.timestamp - a.timestamp);
  const picked = [...upcoming.slice(0, 20), ...past.slice(0, cap - Math.min(upcoming.length, 20))];
  if (picked.length < cap) picked.push(...upcoming.slice(20, 20 + (cap - picked.length)));
  return picked.sort((a, b) => b.timestamp - a.timestamp);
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

  const title =
    kind === "contact"
      ? `${props.firstname ?? ""} ${props.lastname ?? ""}`.trim() || props.email || "Contact"
      : kind === "company"
        ? props.name || props.domain || "Company"
        : props.dealname || "Deal";
  const subtitle =
    kind === "contact"
      ? [props.jobtitle, title === props.email ? "" : props.email].filter(Boolean).join(" · ")
      : kind === "company"
        ? title === props.domain
          ? ""
          : (props.domain ?? "")
        : // Stage only: the amount is already a property below, and the
          // header repeating it was pure duplication.
          (dealLabels.stage ?? "");

  const properties: HubSpotDetailProperty[] = [];
  const seenValues = new Set<string>();
  for (const spec of specs) {
    const raw = props[spec.key]?.trim();
    if (!raw) continue;
    let value = formatValue(spec, raw);
    if (spec.format === "owner" && ownerName) value = ownerName;
    if (spec.format === "stage" && dealLabels.stage) value = dealLabels.stage;
    if (spec.format === "pipeline" && dealLabels.pipeline) value = dealLabels.pipeline;
    if (!value) continue;
    // Dedupe: a property that just repeats the header title/subtitle
    // (Email under an email-titled contact, Domain under a domain-titled
    // company) or an earlier property (Website == Domain) is noise.
    const normalized = value.toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (value === title) continue;
    if ((spec.key === "email" || spec.key === "domain") && subtitle.includes(value)) continue;
    if (seenValues.has(normalized)) continue;
    seenValues.add(normalized);
    properties.push({ label: spec.label, value });
  }

  return { kind, id: recordId, title, subtitle, properties, associations, activities, warnings };
}
