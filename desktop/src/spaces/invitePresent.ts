/** The CS3 preview fields, whether they sit on the invite row or under `preview`. */

export type PresentedInvite = {
  id: string;
  space_id: string;
  name: string;
  description: string;
  org_domain: string;
  inviter_email: string;
  inviter_name: string;
  member_count: number;
  rules: { domains: string[]; emails: string[]; exclusions: string[] } | null;
  status: string;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/** Pull stores the Postgres preview under `preview`. The card and the join dialog read one shape. */
export function presentInvite(row: Record<string, unknown>): PresentedInvite | null {
  const preview = record(row.preview);
  const src = preview ?? row;
  const id = text(src.invite_id) || text(row.invite_id) || text(row.id);
  if (!id) return null;
  const rulesRaw = record(src.rules) ?? record(row.rules);
  const count = Number(src.member_count ?? row.member_count);
  return {
    id,
    space_id: text(src.space_id) || text(row.space_id),
    name: text(src.name) || text(row.name) || "Shared Space",
    description: text(src.description) || text(row.description),
    org_domain: text(src.org_domain) || text(row.org_domain),
    inviter_email: text(src.inviter_email) || text(row.inviter_email),
    inviter_name: text(src.inviter_name) || text(row.inviter_name),
    member_count: Number.isFinite(count) && count > 0 ? count : 1,
    rules: rulesRaw
      ? { domains: strings(rulesRaw.domains), emails: strings(rulesRaw.emails), exclusions: strings(rulesRaw.exclusions) }
      : null,
    status: text(row.status) || text(src.status) || "pending",
  };
}
