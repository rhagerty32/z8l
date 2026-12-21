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
 * What the latest history event says about a thread.
 * `land` — a message or label arrived, so the thread has to end up in this mailbox.
 * `gone` — the last event deleted the message.
 * `touch` — labels changed on a thread that should already exist.
 */
export type ThreadFate = "land" | "gone" | "touch";

export type ClassifiedThread = {
  id: string;
  fate: ThreadFate;
  /**
   * Gmail message ids a fetch has to contain before the thread may be saved.
   * A send often shows up only as a SENT label, and threads.get lags that record.
   * Empty once the last event deleted the thread.
   */
  requireMessageIDs: string[];
};

/**
 * Thread ids in first-seen order whose history needs a re-read, with the fate of each.
 * Without `echoes` this is every thread any record mentions. Each record's `messages` list is
 * redundant when it carries typed entries, so it only counts for records that have none.
 * A later add or delete replaces the fate. A label removal does not.
 */
export function classifyHistoryThreads(
  records: GmailHistoryRecord[],
  echoes?: WriteEchoes,
  now = Date.now(),
): ClassifiedThread[] {
  const ordered: { id: string; fate: ThreadFate }[] = [];
  const index = new Map<string, number>();
  const required = new Map<string, Set<string>>();
  const requireMessage = (threadId: string | undefined, messageId: string | undefined) => {
    if (!threadId || !messageId) return;
    const set = required.get(threadId) ?? new Set<string>();
    set.add(messageId);
    required.set(threadId, set);
  };
  const take = (id: string | undefined, fate: ThreadFate) => {
    if (!id) return;
    const at = index.get(id);
    if (at === undefined) {
      index.set(id, ordered.length);
      ordered.push({ id, fate });
    } else if (fate !== "touch") {
      ordered[at] = { id, fate };
    }
    if (fate === "gone") required.delete(id);
  };
  for (const record of records) {
    const added = record.messagesAdded ?? [];
    const deleted = record.messagesDeleted ?? [];
    const labelsAdded = record.labelsAdded ?? [];
    const labelsRemoved = record.labelsRemoved ?? [];
    if (added.length + deleted.length + labelsAdded.length + labelsRemoved.length === 0) {
      for (const message of record.messages ?? []) {
        take(message.threadId, "land");
        requireMessage(message.threadId, message.id);
      }
      continue;
    }
    for (const item of added) {
      take(item.message?.threadId, "land");
      requireMessage(item.message?.threadId, item.message?.id);
    }
    for (const item of deleted) take(item.message?.threadId, "gone");
    for (const item of labelsAdded) {
      const id = item.message?.threadId;
      if (!id || echoes?.isEcho("added", id, item.labelIds, now)) continue;
      take(id, "land");
      if (item.labelIds?.includes("SENT")) requireMessage(id, item.message?.id);
    }
    for (const item of labelsRemoved) {
      const id = item.message?.threadId;
      if (!id || echoes?.isEcho("removed", id, item.labelIds, now)) continue;
      take(id, "touch");
    }
  }
  return ordered.map((row) => ({
    ...row,
    requireMessageIDs: row.fate === "land" ? [...(required.get(row.id) ?? [])] : [],
  }));
}

/** Thread ids in first-seen order whose history needs a re-read. */
export function changedThreadIDs(records: GmailHistoryRecord[], echoes?: WriteEchoes, now = Date.now()): string[] {
  return classifyHistoryThreads(records, echoes, now).map((row) => row.id);
}

/**
 * A threads.get 404 on a thread this mailbox does not have yet.
 * `retry` keeps the id until Gmail returns the thread. A new message often 404s for a moment
 * after history names it; treating that as a delete drops the mail forever.
 * `remove` is a thread we already stored, or one history says was deleted.
 * `skip` is a label change for a thread we never stored.
 */
export function missingThreadAction(fate: ThreadFate | undefined, known: boolean): "remove" | "retry" | "skip" {
  if (known) return "remove";
  if (fate === "gone") return "remove";
  if (fate === "touch") return "skip";
  return "retry";
}

/**
 * Genuinely new incoming messages in a history batch, for opt-in usage
 * statistics. Only `messagesAdded` counts — label changes, parked-thread
 * retries and full/backfill syncs never reach here, so initial sync cannot
 * inflate the number. Own sends/drafts and spam/trash arrivals are excluded.
 */
export function countReceivedMessages(records: GmailHistoryRecord[]): number {
  const seen = new Set<string>();
  let count = 0;
  for (const record of records) {
    for (const item of record.messagesAdded ?? []) {
      const id = item.message?.id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const labels = item.message?.labelIds ?? [];
      if (labels.includes("SENT") || labels.includes("DRAFT") || labels.includes("SPAM") || labels.includes("TRASH")) {
        continue;
      }
      count += 1;
    }
  }
  return count;
}
