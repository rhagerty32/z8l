/**
 * Gmail filters and verified forwarding addresses for Settings → Filters & forwarding.
 * Pure mapping between the form and Gmail's criteria/action, plus search, size units,
 * missing-scope detection, and the create-then-delete edit path.
 *
 * Keep this file free of Node and Electron imports so the renderer can share it.
 */

import { categoryFilterAction, inboxTabFromCategoryLabel, isInboxTab } from "./categoryLabels.js";
import type { InboxTab } from "./types.js";

type GmailSettingsFilter = {
  id?: string;
  criteria?: Record<string, unknown>;
  action?: Record<string, unknown>;
};

type GmailFilterRule = {
  criteria: Record<string, unknown>;
  action: Record<string, unknown>;
};

export const GMAIL_FORWARDING_SETTINGS_URL = "https://mail.google.com/mail/u/0/#settings/fwdandpop";

export const SIZE_UNITS = ["bytes", "kb", "mb"] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
export type SizeComparison = "larger" | "smaller";

export type MailFilterDraft = {
  from: string;
  to: string;
  subject: string;
  includes: string;
  excludes: string;
  hasAttachment: boolean;
  sizeComparison: SizeComparison | "";
  sizeValue: string;
  sizeUnit: SizeUnit;
  addLabelIds: string[];
  removeLabelIds: string[];
  skipInbox: boolean;
  markRead: boolean;
  star: boolean;
  neverSpam: boolean;
  trash: boolean;
  forward: string;
  /** Gmail inbox category to apply. Empty means leave the category alone. */
  category: InboxTab | "";
};

export type MailFilterPill = {
  kind: "label" | "remove" | "action" | "forward";
  text: string;
};

export type MailFilterView = MailFilterDraft & {
  id: string;
  criteriaLine: string;
  pills: MailFilterPill[];
  addLabelNames: string[];
  removeLabelNames: string[];
};

export type LabelLookup = { id: string; name: string };

export type ForwardingAddress = {
  email: string;
  verificationStatus: string;
};

const SYSTEM_LABELS = new Set([
  "INBOX",
  "UNREAD",
  "STARRED",
  "SPAM",
  "TRASH",
  "IMPORTANT",
  "SENT",
  "DRAFT",
  "CHAT",
  "CATEGORY_PERSONAL",
  "CATEGORY_SOCIAL",
  "CATEGORY_PROMOTIONS",
  "CATEGORY_UPDATES",
  "CATEGORY_FORUMS",
]);

const UNIT_BYTES: Record<SizeUnit, number> = {
  bytes: 1,
  kb: 1024,
  mb: 1024 * 1024,
};

const clean = (value: unknown, max = 500): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export function emptyMailFilterDraft(): MailFilterDraft {
  return {
    from: "",
    to: "",
    subject: "",
    includes: "",
    excludes: "",
    hasAttachment: false,
    sizeComparison: "",
    sizeValue: "",
    sizeUnit: "mb",
    addLabelIds: [],
    removeLabelIds: [],
    skipInbox: false,
    markRead: false,
    star: false,
    neverSpam: false,
    trash: false,
    forward: "",
    category: "",
  };
}

export function isUserLabelId(id: string): boolean {
  return /^Label_[A-Za-z0-9_-]{1,80}$/.test(id);
}

export function sizeToBytes(value: number, unit: SizeUnit): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * UNIT_BYTES[unit]);
}

export function bytesToSize(bytes: number): { value: number; unit: SizeUnit } {
  const size = Math.max(0, Math.round(bytes));
  if (size > 0 && size % UNIT_BYTES.mb === 0) return { value: size / UNIT_BYTES.mb, unit: "mb" };
  if (size > 0 && size % UNIT_BYTES.kb === 0) return { value: size / UNIT_BYTES.kb, unit: "kb" };
  return { value: size, unit: "bytes" };
}

export function formatSizeLabel(bytes: number, comparison: SizeComparison): string {
  const { value, unit } = bytesToSize(bytes);
  const unitLabel = unit === "mb" ? "MB" : unit === "kb" ? "KB" : "Bytes";
  const op = comparison === "smaller" ? "<" : ">";
  return `Size ${op} ${value} ${unitLabel}`;
}

function uniqueIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function labelName(id: string, labels: readonly LabelLookup[]): string {
  return labels.find((label) => label.id === id)?.name ?? id;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function parseMailFilterDraft(raw: unknown): MailFilterDraft {
  const body = (raw ?? {}) as Record<string, unknown>;
  const comparison = body.sizeComparison === "larger" || body.sizeComparison === "smaller" ? body.sizeComparison : "";
  const unit = body.sizeUnit === "kb" || body.sizeUnit === "bytes" || body.sizeUnit === "mb" ? body.sizeUnit : "mb";
  return {
    from: clean(body.from),
    to: clean(body.to),
    subject: clean(body.subject),
    includes: clean(body.includes ?? body.query),
    excludes: clean(body.excludes ?? body.negatedQuery),
    hasAttachment: body.hasAttachment === true,
    sizeComparison: comparison,
    sizeValue: clean(body.sizeValue, 20),
    sizeUnit: unit,
    addLabelIds: uniqueIds(body.addLabelIds).filter(isUserLabelId),
    removeLabelIds: uniqueIds(body.removeLabelIds).filter(isUserLabelId),
    skipInbox: body.skipInbox === true,
    markRead: body.markRead === true,
    star: body.star === true,
    neverSpam: body.neverSpam === true,
    trash: body.trash === true,
    forward: clean(body.forward, 320).toLowerCase(),
    category: isInboxTab(body.category) ? body.category : "",
  };
}

export function draftHasCriteria(draft: MailFilterDraft): boolean {
  return Boolean(
    draft.from ||
      draft.to ||
      draft.subject ||
      draft.includes ||
      draft.excludes ||
      draft.hasAttachment ||
      (draft.sizeComparison && draft.sizeValue.trim()),
  );
}

export function draftHasAction(draft: MailFilterDraft): boolean {
  return Boolean(
    draft.addLabelIds.length ||
      draft.removeLabelIds.length ||
      draft.skipInbox ||
      draft.markRead ||
      draft.star ||
      draft.neverSpam ||
      draft.trash ||
      draft.forward ||
      draft.category,
  );
}

export function validateMailFilterDraft(draft: MailFilterDraft): string | null {
  if (!draftHasCriteria(draft)) return "Give the filter something to match.";
  if (draft.sizeComparison || draft.sizeValue.trim()) {
    const amount = Number(draft.sizeValue);
    if (!draft.sizeComparison || !Number.isFinite(amount) || amount <= 0) {
      return "Enter a size greater than zero.";
    }
  }
  if (draft.forward && !draft.forward.includes("@")) return "Pick a verified forwarding address.";
  if (draft.category && !isInboxTab(draft.category)) return "Pick a category.";
  if (!draftHasAction(draft)) return "Pick at least one action.";
  for (const id of [...draft.addLabelIds, ...draft.removeLabelIds]) {
    if (!isUserLabelId(id)) return "That label is not on Gmail yet.";
  }
  return null;
}

export function serializeMailFilter(draft: MailFilterDraft): GmailFilterRule | { error: string } {
  const error = validateMailFilterDraft(draft);
  if (error) return { error };
  const criteria: Record<string, unknown> = {};
  if (draft.from) criteria.from = draft.from;
  if (draft.to) criteria.to = draft.to;
  if (draft.subject) criteria.subject = draft.subject;
  if (draft.includes) criteria.query = draft.includes;
  if (draft.excludes) criteria.negatedQuery = draft.excludes;
  if (draft.hasAttachment) criteria.hasAttachment = true;
  if (draft.sizeComparison && draft.sizeValue.trim()) {
    criteria.size = sizeToBytes(Number(draft.sizeValue), draft.sizeUnit);
    criteria.sizeComparison = draft.sizeComparison;
  }
  const addLabelIds: string[] = [];
  const removeLabelIds: string[] = [];
  if (draft.star) addLabelIds.push("STARRED");
  if (draft.trash) addLabelIds.push("TRASH");
  addLabelIds.push(...draft.addLabelIds);
  if (draft.skipInbox) removeLabelIds.push("INBOX");
  if (draft.markRead) removeLabelIds.push("UNREAD");
  if (draft.neverSpam) removeLabelIds.push("SPAM");
  removeLabelIds.push(...draft.removeLabelIds);
  if (draft.category) {
    const category = categoryFilterAction(draft.category);
    for (const id of category.addLabelIds) {
      if (!addLabelIds.includes(id)) addLabelIds.push(id);
    }
    for (const id of category.removeLabelIds) {
      if (!removeLabelIds.includes(id)) removeLabelIds.push(id);
    }
  }
  const action: Record<string, unknown> = {};
  if (addLabelIds.length) action.addLabelIds = addLabelIds;
  if (removeLabelIds.length) action.removeLabelIds = removeLabelIds;
  if (draft.forward) action.forward = draft.forward;
  return { criteria, action };
}

export function deserializeMailFilter(
  filter: GmailSettingsFilter,
  labels: readonly LabelLookup[] = [],
): MailFilterView {
  const draft = emptyMailFilterDraft();
  const criteria = filter.criteria ?? {};
  const action = filter.action ?? {};
  draft.from = clean(criteria.from);
  draft.to = clean(criteria.to);
  draft.subject = clean(criteria.subject);
  draft.includes = clean(criteria.query);
  draft.excludes = clean(criteria.negatedQuery);
  draft.hasAttachment = criteria.hasAttachment === true;
  const size = asNumber(criteria.size);
  const comparison = criteria.sizeComparison === "smaller" || criteria.sizeComparison === "larger" ? criteria.sizeComparison : "";
  if (size != null && size > 0 && comparison) {
    const converted = bytesToSize(size);
    draft.sizeComparison = comparison;
    draft.sizeValue = String(converted.value);
    draft.sizeUnit = converted.unit;
  }
  const add = asStringArray(action.addLabelIds);
  const remove = asStringArray(action.removeLabelIds);
  draft.star = add.includes("STARRED");
  draft.trash = add.includes("TRASH");
  draft.skipInbox = remove.includes("INBOX");
  draft.markRead = remove.includes("UNREAD");
  draft.neverSpam = remove.includes("SPAM");
  draft.addLabelIds = add.filter((id) => !SYSTEM_LABELS.has(id));
  draft.removeLabelIds = remove.filter((id) => !SYSTEM_LABELS.has(id));
  draft.category = add.map(inboxTabFromCategoryLabel).find((tab) => tab != null) ?? "";
  draft.forward = clean(action.forward, 320).toLowerCase();
  const addLabelNames = draft.addLabelIds.map((id) => labelName(id, labels));
  const removeLabelNames = draft.removeLabelIds.map((id) => labelName(id, labels));
  return {
    ...draft,
    id: typeof filter.id === "string" ? filter.id : "",
    criteriaLine: describeMailFilterCriteria(draft),
    pills: mailFilterPills(draft, labels),
    addLabelNames,
    removeLabelNames,
  };
}

export function describeMailFilterCriteria(draft: MailFilterDraft): string {
  const parts: string[] = [];
  if (draft.from) parts.push(`From: ${draft.from}`);
  if (draft.to) parts.push(`To / Cc: ${draft.to}`);
  if (draft.subject) parts.push(`Subject: ${draft.subject}`);
  if (draft.includes) parts.push(`Includes: ${draft.includes}`);
  if (draft.excludes) parts.push(`Doesn't have: ${draft.excludes}`);
  if (draft.hasAttachment) parts.push("Has attachment");
  if (draft.sizeComparison && draft.sizeValue.trim()) {
    parts.push(formatSizeLabel(sizeToBytes(Number(draft.sizeValue), draft.sizeUnit), draft.sizeComparison));
  }
  return parts.join(" · ") || "Matching mail";
}

export function mailFilterPills(draft: MailFilterDraft, labels: readonly LabelLookup[] = []): MailFilterPill[] {
  const pills: MailFilterPill[] = [];
  for (const id of draft.addLabelIds) pills.push({ kind: "label", text: `Label: ${labelName(id, labels)}` });
  for (const id of draft.removeLabelIds) pills.push({ kind: "remove", text: `Remove: ${labelName(id, labels)}` });
  if (draft.skipInbox && !draft.trash) pills.push({ kind: "action", text: "Archive" });
  if (draft.skipInbox && draft.trash) pills.push({ kind: "remove", text: "Remove: Inbox" });
  if (draft.markRead) pills.push({ kind: "action", text: "Mark as read" });
  if (draft.star) pills.push({ kind: "action", text: "Star" });
  if (draft.neverSpam) pills.push({ kind: "action", text: "Never spam" });
  if (draft.trash) pills.push({ kind: "action", text: "Delete" });
  if (draft.category) pills.push({ kind: "action", text: `Category: ${draft.category}` });
  if (draft.forward) pills.push({ kind: "forward", text: `Forward → ${draft.forward}` });
  return pills;
}

function quoteTerm(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/[\s:()"]/.test(trimmed)) return `"${trimmed.replace(/"/g, "")}"`;
  return trimmed;
}

function sizeSearchTerm(bytes: number, comparison: SizeComparison): string {
  const { value, unit } = bytesToSize(bytes);
  const suffix = unit === "mb" ? `${value}M` : unit === "kb" ? `${value}K` : String(value);
  return `${comparison === "smaller" ? "smaller" : "larger"}:${suffix}`;
}

/** Gmail `q` that matches the same mail as this filter, for the live match count. */
export function mailFilterSearchQuery(draft: MailFilterDraft): string {
  const parts: string[] = [];
  if (draft.from) parts.push(`from:${quoteTerm(draft.from)}`);
  if (draft.to) {
    const term = quoteTerm(draft.to);
    parts.push(`{to:${term} cc:${term} bcc:${term}}`);
  }
  if (draft.subject) parts.push(`subject:${quoteTerm(draft.subject)}`);
  if (draft.includes) parts.push(draft.includes);
  if (draft.excludes) parts.push(`-(${draft.excludes})`);
  if (draft.hasAttachment) parts.push("has:attachment");
  if (draft.sizeComparison && draft.sizeValue.trim()) {
    parts.push(sizeSearchTerm(sizeToBytes(Number(draft.sizeValue), draft.sizeUnit), draft.sizeComparison));
  }
  return parts.join(" ");
}

export function mailFilterHaystack(filter: MailFilterView): string {
  return [
    filter.from,
    filter.to,
    filter.subject,
    filter.includes,
    filter.excludes,
    filter.forward,
    filter.criteriaLine,
    ...filter.addLabelNames,
    ...filter.removeLabelNames,
    ...filter.pills.map((pill) => pill.text),
  ]
    .join(" ")
    .toLowerCase();
}

/** Local list search across sender, subject, labels, and forwarding address. */
export function mailFilterMatchesQuery(filter: MailFilterView, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = mailFilterHaystack(filter);
  return q.split(/\s+/).every((part) => hay.includes(part));
}

export function verifiedForwardingAddresses(rows: readonly ForwardingAddress[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.verificationStatus !== "accepted") continue;
    const email = row.email.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

export function isGmailSettingsScopeError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = "status" in error ? Number((error as { status?: unknown }).status) : NaN;
  if (status !== 403) return false;
  if ("isQuotaExceeded" in error && (error as { isQuotaExceeded?: boolean }).isQuotaExceeded) return false;
  const reason = "reason" in error ? String((error as { reason?: unknown }).reason ?? "") : "";
  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? "");
  const text = `${reason} ${message}`;
  if (/quota|rate.?limit/i.test(text)) return false;
  return /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient/i.test(text);
}

export type FilterReplaceResult<T> =
  | { ok: true; created: T; deletedOld: true }
  | { ok: true; created: T; deletedOld: false; deleteError: string }
  | { ok: false; error: string; created: false };

/**
 * Gmail has no filter update. Create the replacement first, then delete the old
 * filter. A failed create leaves the old filter in place.
 */
export async function replaceGmailFilter<T>(opts: {
  create: () => Promise<T>;
  deleteOld: () => Promise<void>;
}): Promise<FilterReplaceResult<T>> {
  let created: T;
  try {
    created = await opts.create();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn’t create the filter.", created: false };
  }
  try {
    await opts.deleteOld();
    return { ok: true, created, deletedOld: true };
  } catch (error) {
    return {
      ok: true,
      created,
      deletedOld: false,
      deleteError: error instanceof Error ? error.message : "Couldn’t delete the old filter.",
    };
  }
}

export function applyLabelIds(draft: MailFilterDraft): { addLabelIds: string[]; removeLabelIds: string[] } {
  const rule = serializeMailFilter(draft);
  if ("error" in rule) return { addLabelIds: [], removeLabelIds: [] };
  return {
    addLabelIds: asStringArray(rule.action.addLabelIds),
    removeLabelIds: asStringArray(rule.action.removeLabelIds),
  };
}
