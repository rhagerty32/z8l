import type { Nav } from "./types";

/** Sidebar mailbox rows, in the order they ship before anyone drags them. */
export const DEFAULT_SIDEBAR_MAILBOXES = [
  "box:all",
  "view:primary",
  "view:todo",
  "view:updates",
  "view:social",
  "view:promotions",
  "view:forums",
  "box:sent",
  "box:drafts",
  "box:archive",
  "box:spam",
  "box:trash",
  "box:snoozed",
  "box:scheduled",
] as const;

export type SidebarMailboxId = (typeof DEFAULT_SIDEBAR_MAILBOXES)[number];

const MAILBOX_IDS = new Set<string>(DEFAULT_SIDEBAR_MAILBOXES);

export function sanitizeSidebarMailboxOrder(value: unknown): string[] {
  return sanitizeSidebarIdOrder(value).filter((id) => MAILBOX_IDS.has(id));
}

/** Sidebar sections below the mailboxes, in the order they ship. Dragging a
 * section head (or Alt+Arrow on it) reorders them; the order is a synced
 * user setting (`sidebar.section_order`). */
export const DEFAULT_SIDEBAR_SECTIONS = ["external", "spaces", "labels"] as const;

export type SidebarSectionId = (typeof DEFAULT_SIDEBAR_SECTIONS)[number];

const SECTION_IDS = new Set<string>(DEFAULT_SIDEBAR_SECTIONS);

export function sanitizeSidebarSectionOrder(value: unknown): string[] {
  return sanitizeSidebarIdOrder(value).filter((id) => SECTION_IDS.has(id));
}

/** Section ids in saved order; sections missing from the save keep built-in order at the end. */
export function orderSidebarSections(saved: readonly string[]): SidebarSectionId[] {
  return orderSidebarItems(DEFAULT_SIDEBAR_SECTIONS, saved, (id) => id);
}

export function sanitizeSidebarIdOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** Apply a saved id list. Unknown saved ids are ignored. Items missing from the save keep their incoming order at the end. */
export function orderSidebarItems<T>(items: readonly T[], saved: readonly string[], idOf: (item: T) => string): T[] {
  if (!saved.length) return [...items];
  const byId = new Map(items.map((item) => [idOf(item), item]));
  const seen = new Set<string>();
  const ordered: T[] = [];
  for (const id of saved) {
    const item = byId.get(id);
    if (!item || seen.has(id)) continue;
    seen.add(id);
    ordered.push(item);
  }
  for (const item of items) {
    const id = idOf(item);
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(item);
  }
  return ordered;
}

/**
 * Move `fromId` so it lands at `toIndex` in the list that still contains it.
 * `toIndex` is the slot before that row, or `ids.length` to move to the end.
 * Returns the same ids when the drop does not change order.
 */
export function moveSidebarItem(ids: readonly string[], fromId: string, toIndex: number): string[] {
  const from = ids.indexOf(fromId);
  if (from < 0) return [...ids];
  const next = ids.filter((id) => id !== fromId);
  let insert = toIndex;
  if (from < toIndex) insert -= 1;
  insert = Math.max(0, Math.min(next.length, insert));
  if (insert === from) return [...ids];
  next.splice(insert, 0, fromId);
  return next;
}

/**
 * Write a reordered visible list back into the full saved order.
 * Ids that were hidden (Sent while the Sent mailbox is off, Inbox in Gmail mode)
 * stay next to the same neighbor they had before.
 */
export function mergeSidebarOrder(
  previous: readonly string[],
  defaults: readonly string[],
  visibleOrdered: readonly string[],
): string[] {
  const visible = new Set(visibleOrdered);
  const base = previous.length ? previous : defaults;
  const hidden: string[] = [];
  const seen = new Set<string>();
  for (const id of base) {
    if (visible.has(id) || seen.has(id)) continue;
    seen.add(id);
    hidden.push(id);
  }
  for (const id of defaults) {
    if (visible.has(id) || seen.has(id)) continue;
    seen.add(id);
    hidden.push(id);
  }
  const result = [...visibleOrdered];
  for (const id of hidden) {
    const baseIndex = base.indexOf(id);
    let insertAt = result.length;
    let placed = false;
    for (let i = baseIndex - 1; i >= 0; i -= 1) {
      const at = result.indexOf(base[i]);
      if (at >= 0) {
        insertAt = at + 1;
        placed = true;
        break;
      }
    }
    if (!placed) {
      for (let i = baseIndex + 1; i < base.length; i += 1) {
        const at = result.indexOf(base[i]);
        if (at >= 0) {
          insertAt = at;
          break;
        }
      }
    }
    result.splice(insertAt, 0, id);
  }
  return result;
}

export function sidebarDropIndex(rows: readonly { top: number; height: number }[], clientY: number): number {
  for (let i = 0; i < rows.length; i += 1) {
    const mid = rows[i].top + rows[i].height / 2;
    if (clientY < mid) return i;
  }
  return rows.length;
}

export function sidebarDropEdge(index: number, count: number, toIndex: number): "before" | "after" | null {
  if (count <= 0) return null;
  if (toIndex <= index && toIndex < count) return index === toIndex ? "before" : null;
  if (toIndex >= count && index === count - 1) return "after";
  return null;
}

/** Every page the sidebar can show. `defaultOn` is what ships today. Locked rows can never be hidden. */
export type SidebarPageGroup = "inbox" | "tabs" | "mailboxes" | "external" | "other";
export type SidebarPage = {
  id: string;
  label: string;
  icon: "imbox" | "primary" | "feed" | "paperTrail" | "unread" | "waiting" | "todo" | "todoList" | "sent" | "drafts" | "archive" | "spam" | "trash" | "snooze" | "schedule" | "social" | "promotions" | "updates" | "forums" | "tag" | "allMail" | "spaces";
  detail: string;
  group: SidebarPageGroup;
  defaultOn: boolean;
  /** Why the row can't be turned off. Present means locked. */
  lock?: string;
};

export const SIDEBAR_PAGES: SidebarPage[] = [
  { id: "view:primary", label: "Inbox", icon: "primary", detail: "Always on. Gmail’s Primary category.", group: "tabs", defaultOn: true, lock: "Inbox can't be hidden." },
  { id: "view:todo", label: "To do", icon: "todoList", detail: "Threads you marked To do.", group: "tabs", defaultOn: true },
  { id: "view:social", label: "Social", icon: "social", detail: "", group: "tabs", defaultOn: true },
  { id: "view:promotions", label: "Promotions", icon: "promotions", detail: "", group: "tabs", defaultOn: true },
  { id: "view:updates", label: "Updates", icon: "updates", detail: "", group: "tabs", defaultOn: true },
  { id: "view:forums", label: "Forums", icon: "forums", detail: "", group: "tabs", defaultOn: true },
  { id: "box:all", label: "All Mail", icon: "allMail", detail: "Every message except Archive, Spam, and Trash.", group: "mailboxes", defaultOn: true },
  { id: "box:sent", label: "Sent", icon: "sent", detail: "Off keeps sent mail in your Inbox.", group: "mailboxes", defaultOn: false },
  { id: "box:drafts", label: "Drafts", icon: "drafts", detail: "", group: "mailboxes", defaultOn: true },
  { id: "box:archive", label: "Archive", icon: "archive", detail: "", group: "mailboxes", defaultOn: true },
  { id: "box:spam", label: "Spam", icon: "spam", detail: "", group: "mailboxes", defaultOn: true },
  { id: "box:trash", label: "Trash", icon: "trash", detail: "", group: "mailboxes", defaultOn: true },
  { id: "box:snoozed", label: "Snoozed", icon: "snooze", detail: "", group: "mailboxes", defaultOn: true },
  { id: "box:scheduled", label: "Scheduled", icon: "schedule", detail: "", group: "mailboxes", defaultOn: true },
  // External sources: CRM data that lives outside Gmail (HubSpot today, more
  // later). Each source is its own page so Settings › Sidebar can show/hide
  // it independently; the sidebar groups them under one External head.
  { id: "external:hubspot", label: "HubSpot", icon: "imbox", detail: "Contacts, companies, deals, and logged email from HubSpot.", group: "external", defaultOn: true },
  { id: "external:gohighlevel", label: "GoHighLevel", icon: "imbox", detail: "Contacts and conversation email from GoHighLevel.", group: "external", defaultOn: true },
  { id: "group:labels", label: "Labels", icon: "tag", detail: "", group: "other", defaultOn: true },
  { id: "group:spaces", label: "Spaces", icon: "spaces", detail: "Mail grouped by people and domains.", group: "other", defaultOn: true },
];

const PAGE_BY_ID = new Map(SIDEBAR_PAGES.map((page) => [page.id, page]));

const FOLD_CATEGORY_IDS = new Set(["view:social", "view:promotions", "view:updates", "view:forums"]);

/** Category-row copy follows the unified-inbox switch in Settings › Sidebar. */
export function sidebarPageDetail(page: SidebarPage, foldHiddenCategories: boolean): string {
  if (page.id === "view:primary") {
    return foldHiddenCategories
      ? "Always on. Primary, plus mail from category tabs you hide."
      : "Always on. Gmail’s Primary category.";
  }
  if (FOLD_CATEGORY_IDS.has(page.id)) {
    return foldHiddenCategories ? "Off keeps this mail in your Inbox." : "";
  }
  return page.detail;
}

export function sidebarPage(id: string): SidebarPage | undefined {
  return PAGE_BY_ID.get(id);
}

/** Saved overrides only. Anything not saved follows `defaultOn`. */
export function sanitizeSidebarItems(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, boolean> = {};
  for (const [rawId, on] of Object.entries(value as Record<string, unknown>)) {
    const id = rawId === "box:spaces" ? "group:spaces" : rawId;
    const page = PAGE_BY_ID.get(id);
    if (!page || page.lock || typeof on !== "boolean" || on === page.defaultOn) continue;
    out[id] = on;
  }
  return out;
}

export function sidebarItemOn(items: Readonly<Record<string, boolean>>, id: string): boolean {
  const page = PAGE_BY_ID.get(id);
  if (!page) return true;
  if (page.lock) return true;
  return items[id] ?? page.defaultOn;
}

/** A hidden row stays off the sidebar. A remaining count does not put it back. */
export function sidebarRowShown(on: boolean): boolean {
  return on;
}

/** Set one row. Matching the default drops the override, so Reset has nothing left to undo. */
export function setSidebarItem(items: Readonly<Record<string, boolean>>, id: string, on: boolean): Record<string, boolean> {
  return sanitizeSidebarItems({ ...items, [id]: on });
}

/** The sidebar stop that opens `nav`, or null when no sidebar row does. */
export function sidebarStopForNav(nav: Nav): string | null {
  switch (nav.kind) {
    case "unread":
      return "view:unread";
    case "waiting":
      return "view:waiting";
    case "todo":
      return "view:todo";
    case "all":
      return "box:all";
    case "snoozed":
      return "box:snoozed";
    case "scheduled":
      return "box:scheduled";
    case "tab":
      return `view:${nav.tab}`;
    case "z8l":
      return `view:${nav.bucket}`;
    case "mailbox":
      return `box:${nav.mailbox}`;
    case "label":
      return "group:labels";
    default:
      return null;
  }
}

/** Hiding the page you are looking at sends you home. Hiding any other page leaves the view alone. */
export function navAfterHiding(nav: Nav, hiddenId: string, home: Nav): Nav | null {
  return sidebarStopForNav(nav) === hiddenId ? home : null;
}

/** The pref patch that turns one sidebar page on or off. Sent is the General switch under another name. */
export function sidebarItemPatch(
  items: Readonly<Record<string, boolean>>,
  id: string,
  on: boolean,
): { legacySentMailbox: boolean } | { sidebarItems: Record<string, boolean> } {
  return id === "box:sent" ? { legacySentMailbox: on } : { sidebarItems: setSidebarItem(items, id, on) };
}
