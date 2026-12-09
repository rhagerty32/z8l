/**
 * Gmail filters that remove UNREAD as mail arrives. Filters never touch mail already in the mailbox.
 * The renderer sends a target (a category, Feed, Paper Trail, or a label). This module turns that
 * into the search query and decides which of our filters to create or delete.
 */

export const AUTO_READ_CATEGORIES = ["primary", "social", "promotions", "updates", "forums"] as const;
export type AutoReadCategory = (typeof AUTO_READ_CATEGORIES)[number];

const FEED_CATEGORIES: AutoReadCategory[] = ["promotions", "social", "forums"];

export type AutoReadTarget =
  | { kind: "category"; category: AutoReadCategory }
  | { kind: "feed" }
  | { kind: "paperTrail" }
  | { kind: "label"; id: string };

export type AutoReadStatus = {
  categories: string[];
  labelIds: string[];
};

export type SettingsFilter = {
  id?: string;
  criteria?: Record<string, unknown>;
  action?: Record<string, unknown>;
};

export type AutoReadChange = {
  create: string[];
  deleteIds: string[];
};

const CATEGORY_SET = new Set<string>(AUTO_READ_CATEGORIES);

export function categoryQuery(category: AutoReadCategory): string {
  return `category:${category}`;
}

/** Gmail search for mail that already carries this label when the filter runs. */
export function labelQuery(name: string): string | null {
  const cleaned = name.replace(/"/g, "").trim();
  if (!cleaned || cleaned.length > 225) return null;
  if (/^[A-Za-z0-9_./+-]+$/.test(cleaned)) return `label:${cleaned}`;
  return `label:"${cleaned}"`;
}

export function resolveAutoReadTarget(
  raw: unknown,
  labels: { id: string; name: string }[],
): { queries: string[] } | null {
  if (!raw || typeof raw !== "object") return null;
  const kind = (raw as { kind?: unknown }).kind;
  if (kind === "category") {
    const category = (raw as { category?: unknown }).category;
    if (typeof category !== "string" || !CATEGORY_SET.has(category)) return null;
    return { queries: [categoryQuery(category as AutoReadCategory)] };
  }
  if (kind === "feed") return { queries: FEED_CATEGORIES.map(categoryQuery) };
  if (kind === "paperTrail") return { queries: [categoryQuery("updates")] };
  if (kind === "label") {
    const id = (raw as { id?: unknown }).id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
    const label = labels.find((item) => item.id === id);
    if (!label) return null;
    const query = labelQuery(label.name);
    if (!query) return null;
    return { queries: [query] };
  }
  return null;
}

export function sameQuery(a: string, b: string): boolean {
  return a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
}

function queryText(criteria: Record<string, unknown> | undefined): string | null {
  if (!criteria) return null;
  let query: string | null = null;
  for (const [key, value] of Object.entries(criteria)) {
    if (value == null || value === "") continue;
    if (key !== "query" || typeof value !== "string" || !value.trim()) return null;
    query = value;
  }
  return query;
}

/** A filter we created: one search query, and the only action is to remove UNREAD. */
export function isMarkReadFilter(filter: SettingsFilter): boolean {
  if (!queryText(filter.criteria)) return false;
  const action = filter.action;
  if (!action) return false;
  let removed = false;
  for (const [key, value] of Object.entries(action)) {
    if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    if (key !== "removeLabelIds" || !Array.isArray(value)) return false;
    if (value.length !== 1 || value[0] !== "UNREAD") return false;
    removed = true;
  }
  return removed;
}

function categoryOf(query: string): AutoReadCategory | null {
  for (const category of AUTO_READ_CATEGORIES) {
    if (sameQuery(query, categoryQuery(category))) return category;
  }
  return null;
}

function labelNameOf(query: string): string | null {
  const match = /^label:(?:"([^"]+)"|(\S+))$/i.exec(query.trim());
  const name = (match?.[1] ?? match?.[2] ?? "").trim();
  return name || null;
}

export function autoReadStatus(filters: SettingsFilter[], labels: { id: string; name: string }[]): AutoReadStatus {
  const categories = new Set<string>();
  const labelIds = new Set<string>();
  for (const filter of filters) {
    if (!isMarkReadFilter(filter)) continue;
    const query = queryText(filter.criteria);
    if (!query) continue;
    const category = categoryOf(query);
    if (category) {
      categories.add(category);
      continue;
    }
    const name = labelNameOf(query);
    if (!name) continue;
    for (const label of labels) {
      if (label.name.toLowerCase() === name.toLowerCase()) labelIds.add(label.id);
    }
  }
  return { categories: [...categories], labelIds: [...labelIds] };
}

export function autoReadChanges(filters: SettingsFilter[], queries: string[], on: boolean): AutoReadChange {
  const ours = filters.filter(isMarkReadFilter);
  if (on) {
    const create = queries.filter((query) => !ours.some((filter) => sameQuery(queryText(filter.criteria) ?? "", query)));
    return { create, deleteIds: [] };
  }
  const deleteIds = ours.flatMap((filter) => {
    if (!filter.id) return [];
    if (!queries.some((query) => sameQuery(queryText(filter.criteria) ?? "", query))) return [];
    return [filter.id];
  });
  return { create: [], deleteIds };
}
