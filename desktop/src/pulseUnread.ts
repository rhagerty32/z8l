import { sidebarItemOn } from "./sidebarOrder.ts";
import type { InboxTab, Nav } from "./types.ts";

/** One sidebar row that can add unread threads to the top total. */
export type PulseStop = {
  id: string;
  nav: Nav;
  /**
   * Threads in this row also sit in other rows.
   * To do, a label, and a space overlap Inbox. Their downloaded threads still count once.
   * Gmail's extra total for the row is not added on top.
   */
  overlaps: boolean;
};

export type PulseSource = {
  localIds: readonly string[];
  remoteUnread: number | null;
  overlaps: boolean;
};

const CATEGORY_TABS: readonly InboxTab[] = ["updates", "social", "promotions", "forums"];

/**
 * Sidebar rows whose unread mail belongs in the top total.
 * A hidden row stays out, even when it still has a count.
 * All Mail stays out. It holds the other rows, so hiding Updates would not change the total.
 */
export function pulseStops(input: {
  sidebarItems: Readonly<Record<string, boolean>>;
  legacySentMailbox: boolean;
  labelsOpen: boolean;
  labelIds: readonly string[];
}): PulseStop[] {
  const on = (id: string) => sidebarItemOn(input.sidebarItems, id);
  const stops: PulseStop[] = [{ id: "view:primary", nav: { kind: "tab", tab: "primary" }, overlaps: false }];
  if (on("view:todo")) stops.push({ id: "view:todo", nav: { kind: "todo" }, overlaps: true });
  for (const tab of CATEGORY_TABS) {
    const id = `view:${tab}`;
    if (on(id)) stops.push({ id, nav: { kind: "tab", tab }, overlaps: false });
  }
  if (input.legacySentMailbox) stops.push({ id: "box:sent", nav: { kind: "mailbox", mailbox: "sent" }, overlaps: false });
  for (const mailbox of ["drafts", "archive", "spam", "trash"] as const) {
    const id = `box:${mailbox}`;
    if (on(id)) stops.push({ id, nav: { kind: "mailbox", mailbox }, overlaps: false });
  }
  if (on("box:snoozed")) stops.push({ id: "box:snoozed", nav: { kind: "snoozed" }, overlaps: false });
  if (on("box:scheduled")) stops.push({ id: "box:scheduled", nav: { kind: "scheduled" }, overlaps: false });
  if (on("group:labels") && input.labelsOpen) {
    for (const id of input.labelIds) {
      stops.push({ id: `label:${id}`, nav: { kind: "label", id }, overlaps: true });
    }
  }
  return stops;
}

/**
 * Unread threads in the showing rows, counted once.
 * A thread Gmail has not downloaded yet still adds to a row that does not overlap another row.
 */
export function pulseUnreadCount(sources: readonly PulseSource[]): number {
  const seen = new Set<string>();
  let extra = 0;
  for (const source of sources) {
    for (const id of source.localIds) seen.add(id);
    if (source.overlaps || source.remoteUnread == null) continue;
    extra += Math.max(0, source.remoteUnread - source.localIds.length);
  }
  return seen.size + extra;
}
