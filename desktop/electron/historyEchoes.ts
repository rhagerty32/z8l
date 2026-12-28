import type { GmailHistoryRecord } from "./gmailApi.js";

/**
 * Our own label writes come back through `history.list` as labelsAdded / labelsRemoved. The local
 * cache already shows the change, so re-reading those threads (40 units each) buys nothing, and a
 * 500-thread archive would otherwise push the next poll over the replay cap and trigger a full resync.
 *
 * A history entry is an echo when every label in it is a label we recently wrote the same way on
 * that thread — and, when the write named its messages, on that message. There is no wildcard:
 * a trash write that cannot enumerate its label changes simply does not suppress history, so the
 * thread is re-read once instead of an external move-to-inbox being swallowed for ten minutes.
 * New messages and deleted messages are never echoes.
 *
 * Echoes are consumed. `classifyHistoryThreads` suppresses every matching record in the batch
 * it is classifying (one write echoes once per message), then removes the matched entries, so
 * the same label change arriving in a later poll is treated as external and re-read.
 */

export const ECHO_TTL_MS = 10 * 60_000;

export type EchoKind = "added" | "removed";

type Written = {
  threadID: string;
  kind: EchoKind;
  label: string;
  at: number;
  /** Messages the write touched. Null = thread-wide (caller did not name messages). */
  messageIDs: Set<string> | null;
};

export class WriteEchoes {
  private entries: Written[] = [];

  /**
   * Record a write of ours. `messageIDs`, when given, scopes the echo to those
   * messages: a label change on any other message in the thread is external.
   * "*" is ignored — see the module note.
   */
  note(
    threadIDs: string[],
    add: string[],
    remove: string[],
    now = Date.now(),
    messageIDs?: readonly string[],
  ): void {
    this.prune(now);
    const scope = messageIDs && messageIDs.length > 0 ? new Set(messageIDs) : null;
    for (const threadID of threadIDs) {
      for (const [kind, labels] of [["added", add], ["removed", remove]] as const) {
        for (const label of labels) {
          if (!label || label === "*") continue;
          const existing = this.entries.find(
            (entry) =>
              entry.threadID === threadID &&
              entry.kind === kind &&
              entry.label === label &&
              sameScope(entry.messageIDs, scope),
          );
          if (existing) existing.at = now;
          else this.entries.push({ threadID, kind, label, at: now, messageIDs: scope ? new Set(scope) : null });
        }
      }
    }
  }

  /** Record a write that touched specific messages of one thread. */
  noteMessages(
    threadID: string,
    messageIDs: readonly string[],
    add: string[],
    remove: string[],
    now = Date.now(),
  ): void {
    this.note([threadID], add, remove, now, messageIDs);
  }

  /**
   * Peek: would this history entry be suppressed as our own echo? Does not
   * consume. `classifyHistoryThreads` is the consuming path.
   */
  isEcho(
    kind: EchoKind,
    threadID: string,
    labelIDs: string[] | undefined,
    now = Date.now(),
    messageID?: string,
  ): boolean {
    return this.match(kind, threadID, labelIDs, now, messageID) !== null;
  }

  /**
   * Consume the entries matching one history entry. Returns true when it was
   * an echo. After this, the same change in a later batch is external.
   */
  consumeEcho(
    kind: EchoKind,
    threadID: string,
    labelIDs: string[] | undefined,
    now = Date.now(),
    messageID?: string,
  ): boolean {
    const matched = this.match(kind, threadID, labelIDs, now, messageID);
    if (!matched) return false;
    const drop = new Set(matched);
    this.entries = this.entries.filter((entry) => !drop.has(entry));
    return true;
  }

  /** Distinct threads with a live echo entry. */
  get size(): number {
    return new Set(this.entries.map((entry) => entry.threadID)).size;
  }

  private match(
    kind: EchoKind,
    threadID: string,
    labelIDs: string[] | undefined,
    now: number,
    messageID?: string,
  ): Written[] | null {
    if (!labelIDs || labelIDs.length === 0) return null;
    const matched: Written[] = [];
    for (const label of labelIDs) {
      const entry = this.entries.find(
        (candidate) =>
          candidate.threadID === threadID &&
          candidate.kind === kind &&
          candidate.label === label &&
          now - candidate.at <= ECHO_TTL_MS &&
          (candidate.messageIDs === null || (messageID !== undefined && candidate.messageIDs.has(messageID))),
      );
      if (!entry) return null;
      matched.push(entry);
    }
    return matched;
  }

  private prune(now: number): void {
    this.entries = this.entries.filter((entry) => now - entry.at <= ECHO_TTL_MS);
  }
}

function sameScope(a: Set<string> | null, b: Set<string> | null): boolean {
  if (a === null || b === null) return a === b;
  return a.size === b.size && [...a].every((id) => b.has(id));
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
  // Echoes matched in this batch are consumed only after the whole batch is
  // classified: one write echoes once per message, and every one of those
  // records is ours. Consuming mid-batch would re-read the thread for the
  // second message; never consuming would swallow a later external change
  // with the same labels for the full TTL.
  const consumed: { kind: EchoKind; threadID: string; labelIDs: string[]; messageID?: string }[] = [];
  const isEcho = (
    kind: EchoKind,
    threadID: string,
    labelIDs: string[] | undefined,
    messageID?: string,
  ): boolean => {
    if (!echoes?.isEcho(kind, threadID, labelIDs, now, messageID)) return false;
    consumed.push({ kind, threadID, labelIDs: [...(labelIDs ?? [])], messageID });
    return true;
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
    for (const item of deleted) {
      take(item.message?.threadId, "gone");
      // A delete is the last word for that message: an earlier required id
      // for a different message must not keep the thread parked, and a later
      // add re-requires its own message.
      if (item.message?.threadId && item.message.id) {
        required.get(item.message.threadId)?.delete(item.message.id);
      }
    }
    for (const item of labelsAdded) {
      const id = item.message?.threadId;
      if (!id || isEcho("added", id, item.labelIds, item.message?.id)) continue;
      take(id, "land");
      if (item.labelIds?.includes("SENT")) requireMessage(id, item.message?.id);
    }
    for (const item of labelsRemoved) {
      const id = item.message?.threadId;
      if (!id || isEcho("removed", id, item.labelIds, item.message?.id)) continue;
      take(id, "touch");
    }
  }
  for (const row of consumed) echoes?.consumeEcho(row.kind, row.threadID, row.labelIDs, now, row.messageID);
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
