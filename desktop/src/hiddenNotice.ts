import { sidebarItemOn } from "./sidebarOrder.ts";
import type { InboxTab } from "./types.ts";

/** Category rows the user can hide. Inbox stays on, so Primary is not in this list. */
export const HIDDEN_NOTICE_TABS = ["social", "promotions", "updates", "forums"] as const satisfies readonly InboxTab[];

const TAB_LABEL: Record<(typeof HIDDEN_NOTICE_TABS)[number], string> = {
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

/** Gmail category labels for the hidden rows. Apple push and the quit watcher skip these. */
export function hiddenCategoryLabelIds(tabs: readonly string[]): string[] {
  const ids: string[] = [];
  for (const tab of tabs) {
    if (tab in TAB_LABEL) ids.push(TAB_LABEL[tab as keyof typeof TAB_LABEL]);
  }
  return ids;
}

/** Sidebar category rows that are off. Their mail is not part of the visible unread count. */
export function hiddenCategoryTabs(items: Readonly<Record<string, boolean>>): InboxTab[] {
  return HIDDEN_NOTICE_TABS.filter((tab) => !sidebarItemOn(items, `view:${tab}`));
}

export function skipsHiddenCategory(
  conversation: { mailbox: string; inboxTab?: string | null },
  hiddenTabs: readonly string[],
): boolean {
  if (hiddenTabs.length === 0 || conversation.mailbox !== "inbox") return false;
  return hiddenTabs.includes(conversation.inboxTab || "primary");
}

/** Unread that can still show a banner. Hidden category rows are already out of the pulse. */
export function noticeBadgeCount(accountUnread: number, hiddenRemoteUnread: number): number {
  const account = Number.isFinite(accountUnread) ? accountUnread : 0;
  const hidden = Number.isFinite(hiddenRemoteUnread) ? hiddenRemoteUnread : 0;
  return Math.max(0, account - Math.max(0, hidden));
}
