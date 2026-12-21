import type { GmailFilterRule, GmailSettingsFilter } from "./gmailApi.js";

/**
 * General Gmail filters from the Settings UI: a small, validated shape over
 * Gmail's criteria/action, plus a human description for listing what exists
 * (including filters made in Gmail web).
 */

export type FilterDraft = {
  from?: string;
  to?: string;
  subject?: string;
  query?: string;
  hasAttachment?: boolean;
  /** Skip Inbox (archive it). */
  skipInbox?: boolean;
  markRead?: boolean;
  star?: boolean;
  trash?: boolean;
  /** User label id to apply. */
  labelId?: string;
};

const clean = (value: string | undefined, max = 500): string => (value ?? "").trim().slice(0, max);

export function buildFilterRule(draft: FilterDraft): GmailFilterRule | { error: string } {
  const criteria: Record<string, unknown> = {};
  if (clean(draft.from)) criteria.from = clean(draft.from);
  if (clean(draft.to)) criteria.to = clean(draft.to);
  if (clean(draft.subject)) criteria.subject = clean(draft.subject);
  if (clean(draft.query)) criteria.query = clean(draft.query);
  if (draft.hasAttachment) criteria.hasAttachment = true;
  if (Object.keys(criteria).length === 0) {
    return { error: "Give the filter something to match (from, to, subject, or search terms)." };
  }
  const addLabelIds: string[] = [];
  const removeLabelIds: string[] = [];
  if (draft.skipInbox) removeLabelIds.push("INBOX");
  if (draft.markRead) removeLabelIds.push("UNREAD");
  if (draft.star) addLabelIds.push("STARRED");
  if (draft.trash) {
    addLabelIds.push("TRASH");
    if (!removeLabelIds.includes("INBOX")) removeLabelIds.push("INBOX");
  }
  const labelId = clean(draft.labelId, 100);
  if (labelId) {
    if (!/^Label_[A-Za-z0-9_-]{1,80}$/.test(labelId)) return { error: "That label is not on Gmail yet." };
    addLabelIds.push(labelId);
  }
  if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
    return { error: "Pick at least one action (skip inbox, mark read, star, label, or delete)." };
  }
  const action: Record<string, unknown> = {};
  if (addLabelIds.length) action.addLabelIds = addLabelIds;
  if (removeLabelIds.length) action.removeLabelIds = removeLabelIds;
  return { criteria, action };
}

export function isBlockFilter(filter: GmailSettingsFilter): boolean {
  const criteria = filter.criteria ?? {};
  const action = filter.action ?? {};
  const add = Array.isArray(action.addLabelIds) ? action.addLabelIds : [];
  return typeof criteria.from === "string" && add.includes("TRASH");
}

export function describeFilter(
  filter: GmailSettingsFilter,
  labelName: (id: string) => string | undefined = () => undefined,
): string {
  const criteria = filter.criteria ?? {};
  const action = filter.action ?? {};
  const match: string[] = [];
  if (typeof criteria.from === "string") match.push(`from ${criteria.from}`);
  if (typeof criteria.to === "string") match.push(`to ${criteria.to}`);
  if (typeof criteria.subject === "string") match.push(`subject “${criteria.subject}”`);
  if (typeof criteria.query === "string") match.push(criteria.query);
  if (criteria.hasAttachment) match.push("has attachment");
  const add = Array.isArray(action.addLabelIds) ? (action.addLabelIds as string[]) : [];
  const remove = Array.isArray(action.removeLabelIds) ? (action.removeLabelIds as string[]) : [];
  const does: string[] = [];
  if (add.includes("TRASH")) does.push("delete");
  if (remove.includes("INBOX") && !add.includes("TRASH")) does.push("skip inbox");
  if (remove.includes("UNREAD")) does.push("mark read");
  if (add.includes("STARRED")) does.push("star");
  for (const id of add) {
    if (id.startsWith("Label_")) does.push(`label ${labelName(id) ?? id}`);
  }
  const left = match.length ? match.join(", ") : "matching mail";
  const right = does.length ? does.join(", ") : "no action";
  return `${left} → ${right}`;
}
