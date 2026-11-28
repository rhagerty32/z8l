import type { GmailHistoryRecord } from "./gmailApi.js";

/**
 * Our own label writes come back through `history.list` as labelsAdded / labelsRemoved. The local
 * cache already shows the change, so re-reading those threads (40 units each) buys nothing, and a
 * 500-thread archive would otherwise push the next poll over the replay cap and trigger a full resync.
 *
 * A history entry is an echo when its thread has a recent write of ours and the labels in the entry
 * are all labels we added (for labelsAdded) or removed (for labelsRemoved). "*" means any label,
 * used for trash, whose exact label changes we do not enumerate. New messages and deleted messages
 * are never echoes.
 */

export const ECHO_TTL_MS = 10 * 60_000;
const ANY = "*";

type Written = { add: Set<string>; remove: Set<string>; at: number };

export class WriteEchoes {
  private byThread = new Map<string, Written>();

  note(threadIDs: string[], add: string[], remove: string[], now = Date.now()): void {
    this.prune(now);
    for (const id of threadIDs) {
      const entry = this.byThread.get(id) ?? { add: new Set<string>(), remove: new Set<string>(), at: now };
      for (const label of add) entry.add.add(label);
      for (const label of remove) entry.remove.add(label);
      entry.at = now;
      this.byThread.set(id, entry);
    }
  }

  isEcho(kind: "added" | "removed", threadID: string, labelIDs: string[] | undefined, now = Date.now()): boolean {
    const entry = this.byThread.get(threadID);
    if (!entry || now - entry.at > ECHO_TTL_MS) return false;
    if (!labelIDs || labelIDs.length === 0) return false;
    const set = kind === "added" ? entry.add : entry.remove;
    return set.has(ANY) || labelIDs.every((label) => set.has(label));
  }

  get size(): number {
    return this.byThread.size;
  }

  private prune(now: number): void {
    for (const [id, entry] of this.byThread) if (now - entry.at > ECHO_TTL_MS) this.byThread.delete(id);
  }
}

/**
 * Thread ids in first-seen order whose history needs a re-read. Without `echoes` this is every
 * thread any record mentions. Each record's `messages` list is redundant when it carries typed
 * entries, so it only counts for records that have none.
 */
export function changedThreadIDs(records: GmailHistoryRecord[], echoes?: WriteEchoes, now = Date.now()): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const take = (id: string | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  for (const record of records) {
    const added = record.messagesAdded ?? [];
    const deleted = record.messagesDeleted ?? [];
    const labelsAdded = record.labelsAdded ?? [];
    const labelsRemoved = record.labelsRemoved ?? [];
    if (added.length + deleted.length + labelsAdded.length + labelsRemoved.length === 0) {
      for (const message of record.messages ?? []) take(message.threadId);
      continue;
    }
    for (const item of added) take(item.message?.threadId);
    for (const item of deleted) take(item.message?.threadId);
    for (const item of labelsAdded) {
      const id = item.message?.threadId;
      if (!id) continue;
      if (echoes?.isEcho("added", id, item.labelIds, now)) continue;
      take(id);
    }
    for (const item of labelsRemoved) {
      const id = item.message?.threadId;
      if (!id) continue;
      if (echoes?.isEcho("removed", id, item.labelIds, now)) continue;
      take(id);
    }
  }
  return ordered;
}
