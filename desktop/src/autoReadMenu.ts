import type { InboxTab, Nav } from "./types.ts";

/** What the sidebar asks the main process to turn on or off. Queries stay on the main side. */
export type AutoReadTarget =
  | { kind: "category"; category: InboxTab }
  | { kind: "feed" }
  | { kind: "paperTrail" }
  | { kind: "label"; id: string };

export type AutoReadStatus = {
  categories: string[];
  labelIds: string[];
};

/** Categories that are not a person's mail. Shown from Inbox and Unread, where those rows are hidden. */
export const UNREAD_AUTO_READ: { id: InboxTab; label: string }[] = [
  { id: "social", label: "Social" },
  { id: "promotions", label: "Promotions" },
  { id: "updates", label: "Updates" },
  { id: "forums", label: "Forums" },
];

const FEED: InboxTab[] = ["promotions", "social", "forums"];

export type AutoReadMenu = { kind: "toggle"; target: AutoReadTarget; toast: string } | { kind: "categories" };

const TAB_LABEL: Record<InboxTab, string> = {
  primary: "Primary",
  social: "Social",
  promotions: "Promotions",
  updates: "Updates",
  forums: "Forums",
};

/**
 * Which context-menu control a sidebar row gets.
 * Inbox and Unread offer the category list, because those rows are the mixed pile.
 * A category, Feed, Paper Trail, or label toggles just that stream.
 */
export function autoReadMenu(nav: Nav, labelName?: string): AutoReadMenu | null {
  if (nav.kind === "unread" || (nav.kind === "z8l" && nav.bucket === "imbox")) return { kind: "categories" };
  if (nav.kind === "tab") {
    // Inbox is Primary. Marking that read would clear real mail, and the other categories have their own rows.
    if (nav.tab === "primary") return null;
    return { kind: "toggle", target: { kind: "category", category: nav.tab }, toast: TAB_LABEL[nav.tab] };
  }
  if (nav.kind === "z8l" && nav.bucket === "feed") {
    return { kind: "toggle", target: { kind: "feed" }, toast: "promotions, social, and forums" };
  }
  if (nav.kind === "z8l" && nav.bucket === "paperTrail") {
    return { kind: "toggle", target: { kind: "paperTrail" }, toast: "Paper Trail" };
  }
  if (nav.kind === "label") {
    const name = labelName?.trim();
    return { kind: "toggle", target: { kind: "label", id: nav.id }, toast: name || "this label" };
  }
  return null;
}

export function autoReadOn(status: AutoReadStatus, target: AutoReadTarget): boolean {
  if (target.kind === "category") return status.categories.includes(target.category);
  if (target.kind === "paperTrail") return status.categories.includes("updates");
  if (target.kind === "feed") return FEED.every((id) => status.categories.includes(id));
  return status.labelIds.includes(target.id);
}

export function optimisticAutoRead(status: AutoReadStatus, target: AutoReadTarget, on: boolean): AutoReadStatus {
  const categories = new Set(status.categories);
  const labelIds = new Set(status.labelIds);
  const cats =
    target.kind === "category"
      ? [target.category]
      : target.kind === "feed"
        ? FEED
        : target.kind === "paperTrail"
          ? ["updates"]
          : [];
  for (const id of cats) {
    if (on) categories.add(id);
    else categories.delete(id);
  }
  if (target.kind === "label") {
    if (on) labelIds.add(target.id);
    else labelIds.delete(target.id);
  }
  return { categories: [...categories], labelIds: [...labelIds] };
}
