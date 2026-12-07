/** Sidebar mailbox rows, in the order they ship before anyone drags them. */
export const DEFAULT_SIDEBAR_MAILBOXES = [
  "view:imbox",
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
