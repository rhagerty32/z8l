import type { InboxTab } from "./types.js";

export const CATEGORY_LABELS = {
  primary: "CATEGORY_PERSONAL",
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
} as const;

export const ALL_CATEGORY_LABEL_IDS: readonly string[] = [
  CATEGORY_LABELS.primary,
  CATEGORY_LABELS.social,
  CATEGORY_LABELS.promotions,
  CATEGORY_LABELS.updates,
  CATEGORY_LABELS.forums,
];

const LABEL_TO_TAB: Record<string, InboxTab> = {
  [CATEGORY_LABELS.primary]: "primary",
  [CATEGORY_LABELS.social]: "social",
  [CATEGORY_LABELS.promotions]: "promotions",
  [CATEGORY_LABELS.updates]: "updates",
  [CATEGORY_LABELS.forums]: "forums",
};

const INBOX_TABS = new Set<string>(Object.keys(CATEGORY_LABELS));

export function categoryLabelId(tab: InboxTab): string {
  return CATEGORY_LABELS[tab];
}

export function inboxTabFromCategoryLabel(id: string): InboxTab | null {
  return LABEL_TO_TAB[id] ?? null;
}

export function categoryModifyDelta(tab: InboxTab): { add: string[]; remove: string[] } {
  const target = categoryLabelId(tab);
  return {
    add: [target],
    remove: ALL_CATEGORY_LABEL_IDS.filter((id) => id !== target),
  };
}

export function categoryFilterAction(tab: InboxTab): { addLabelIds: string[]; removeLabelIds: string[] } {
  const delta = categoryModifyDelta(tab);
  return {
    addLabelIds: delta.add,
    removeLabelIds: delta.remove,
  };
}

export function isInboxTab(value: unknown): value is InboxTab {
  return typeof value === "string" && INBOX_TABS.has(value);
}
