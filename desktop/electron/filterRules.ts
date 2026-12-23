import { ALL_CATEGORY_LABEL_IDS, categoryFilterAction, inboxTabFromCategoryLabel, isInboxTab } from "./categoryLabels.js";
import type { GmailFilterRule, GmailSettingsFilter } from "./gmailApi.js";
import type { InboxTab } from "./types.js";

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
  /** Gmail inbox category to apply. */
  category?: InboxTab;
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
  if (draft.category !== undefined) {
    if (!isInboxTab(draft.category)) return { error: "Pick a category." };
    const category = categoryFilterAction(draft.category);
    for (const id of category.addLabelIds) {
      if (!addLabelIds.includes(id)) addLabelIds.push(id);
    }
    for (const id of category.removeLabelIds) {
      if (!removeLabelIds.includes(id)) removeLabelIds.push(id);
    }
  }
  if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
    return { error: "Pick at least one action (skip inbox, mark read, star, label, category, or delete)." };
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

const SENDER_ROUTE_LABELS = new Set<string>([
  "INBOX",
  "SPAM",
  "TRASH",
  ...ALL_CATEGORY_LABEL_IDS,
]);

export type SenderRoute =
  | { kind: "mailbox"; mailbox: "inbox" | "archive" | "spam" | "trash" }
  | { kind: "category"; tab: InboxTab };

export function isSenderRoute(value: unknown): value is SenderRoute {
  if (!value || typeof value !== "object") return false;
  const route = value as { kind?: unknown; mailbox?: unknown; tab?: unknown };
  if (route.kind === "mailbox") {
    return route.mailbox === "inbox" || route.mailbox === "archive" || route.mailbox === "spam" || route.mailbox === "trash";
  }
  return route.kind === "category" && isInboxTab(route.tab);
}

export function senderRouteFilterAction(route: SenderRoute): { addLabelIds?: string[]; removeLabelIds?: string[] } {
  if (route.kind === "category") return categoryFilterAction(route.tab);
  if (route.mailbox === "inbox") return { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM", "TRASH"] };
  if (route.mailbox === "archive") return { removeLabelIds: ["INBOX"] };
  if (route.mailbox === "spam") return { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] };
  return { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] };
}

export function senderRouteLabel(route: SenderRoute): string {
  if (route.kind === "category") return route.tab[0]!.toUpperCase() + route.tab.slice(1);
  if (route.mailbox === "inbox") return "Inbox";
  if (route.mailbox === "archive") return "Archive";
  if (route.mailbox === "spam") return "Spam";
  return "Trash";
}

function criteriaKeys(criteria: Record<string, unknown>): string[] {
  return Object.keys(criteria).filter((key) => {
    const value = criteria[key];
    return value !== undefined && value !== null && value !== "";
  });
}

/** True when this filter sends one from-address to a Gmail inbox category. */
export function isSenderCategoryFilter(filter: GmailSettingsFilter, email: string): boolean {
  const criteria = filter.criteria ?? {};
  if (typeof criteria.from !== "string") return false;
  if (criteria.from.trim().toLowerCase() !== email.trim().toLowerCase()) return false;
  const action = filter.action ?? {};
  const add = Array.isArray(action.addLabelIds) ? (action.addLabelIds as string[]) : [];
  const remove = Array.isArray(action.removeLabelIds) ? (action.removeLabelIds as string[]) : [];
  return [...add, ...remove].some((id) => ALL_CATEGORY_LABEL_IDS.includes(id));
}

/** True when this filter only routes one from-address to a mailbox or category. */
export function isSenderRouteFilter(filter: GmailSettingsFilter, email: string): boolean {
  const criteria = filter.criteria ?? {};
  if (typeof criteria.from !== "string") return false;
  if (criteria.from.trim().toLowerCase() !== email.trim().toLowerCase()) return false;
  if (criteriaKeys(criteria).some((key) => key !== "from")) return false;
  const action = filter.action ?? {};
  const add = Array.isArray(action.addLabelIds) ? (action.addLabelIds as string[]) : [];
  const remove = Array.isArray(action.removeLabelIds) ? (action.removeLabelIds as string[]) : [];
  const labels = [...add, ...remove];
  if (labels.length === 0) return false;
  if (!labels.every((id) => SENDER_ROUTE_LABELS.has(id))) return false;
  const extra = Object.keys(action).filter((key) => key !== "addLabelIds" && key !== "removeLabelIds");
  return extra.length === 0;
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
  if (add.includes("SPAM")) does.push("spam");
  if (add.includes("INBOX") && !add.includes("SPAM") && !add.includes("TRASH")) does.push("inbox");
  if (remove.includes("INBOX") && !add.includes("TRASH") && !add.includes("SPAM")) does.push("skip inbox");
  if (remove.includes("UNREAD")) does.push("mark read");
  if (add.includes("STARRED")) does.push("star");
  for (const id of add) {
    const tab = inboxTabFromCategoryLabel(id);
    if (tab) does.push(`category ${tab[0]!.toUpperCase()}${tab.slice(1)}`);
  }
  for (const id of add) {
    if (id.startsWith("Label_")) does.push(`label ${labelName(id) ?? id}`);
  }
  const left = match.length ? match.join(", ") : "matching mail";
  const right = does.length ? does.join(", ") : "no action";
  return `${left} → ${right}`;
}
