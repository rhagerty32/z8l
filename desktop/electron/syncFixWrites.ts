/**
 * Label-write, rollback, ingest-freshness and delete helpers for syncWorker
 * (sync audit 2026-12-25, rounds 1-3). Pure functions so the rules are
 * testable without Electron or Gmail.
 */

export type LabelDelta = { add: string[]; remove: string[] };

function uniq(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => id.length > 0))];
}

/**
 * Merge a new user-label delta into a still-unsent one. Intent replacement
 * used to drop the earlier delta: add A offline, then remove B, and A was
 * never written. The latest direction wins per label, and it is kept (not
 * cancelled) because the earlier write may have landed in Gmail even though
 * its confirmation was lost; label writes are idempotent.
 */
export function mergeLabelDelta(existing: LabelDelta, next: LabelDelta): LabelDelta {
  const add = uniq([...existing.add.filter((id) => !next.remove.includes(id)), ...next.add]).filter(
    (id) => !next.remove.includes(id),
  );
  const remove = uniq([...existing.remove.filter((id) => !next.add.includes(id)), ...next.remove]).filter(
    (id) => !next.add.includes(id),
  );
  return { add, remove };
}

/** True when a sent delta covers everything the durable intent still owes Gmail. */
export function deltaCovers(sent: LabelDelta, owed: LabelDelta): boolean {
  return owed.add.every((id) => sent.add.includes(id)) && owed.remove.every((id) => sent.remove.includes(id));
}

/**
 * Which label writes are scoped to the messages known at click time, and
 * which are thread-wide. Mark-read and spam must not eat a reply that
 * arrives after the click, so they name their messages. Star, category,
 * important and user labels describe the thread, and a cached-message subset
 * let uncached/fork-claimed messages escape and pull the thread back.
 */
export function scopedWriteKind(kind: string): boolean {
  return kind === "read" || kind === "unread" || kind === "spam" || kind === "unspam" || kind === "archive";
}

export type InboundSnapshot = {
  knownMessageIDs: readonly string[];
  knownInboundCount?: number;
};

/**
 * A new inbound message past the snapshot an intent was recorded with.
 * Archive/trash already released on this in labelOutbox; read and spam did
 * not, so a reply arriving during the batch/offline window was marked
 * read/spam unseen and the local override kept hiding it.
 */
export function hasNewInbound(
  snapshot: InboundSnapshot,
  conversation: { latestInboundMessageID?: string; inboundCount?: number },
  messages: readonly { gmailMessageID?: string; fromSelf?: boolean; isDraft?: boolean }[] | undefined,
): boolean {
  const known = new Set(snapshot.knownMessageIDs);
  if (messages?.some((m) => m.gmailMessageID && !m.fromSelf && !m.isDraft && !known.has(m.gmailMessageID))) {
    return true;
  }
  const latest = conversation.latestInboundMessageID;
  if (known.size > 0 && latest && !known.has(latest)) return true;
  if (
    typeof conversation.inboundCount === "number" &&
    typeof snapshot.knownInboundCount === "number" &&
    conversation.inboundCount > snapshot.knownInboundCount
  ) {
    return true;
  }
  return false;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => deepEqual(value, b[index]));
  }
  return false;
}

/**
 * Rollback value-match: restore `prev` only when the current value is still
 * the optimistic value this write installed. A newer edit (category A→B→C,
 * first write fails) or an external change must not be clobbered back to A.
 */
export function rollbackValue<T>(prev: T, optimistic: T, current: T): T {
  return deepEqual(current, optimistic) ? prev : current;
}

/**
 * Roll back a user-label intent against the current labels: undo only this
 * intent's delta, keeping labels a newer edit added meanwhile.
 */
export function rollbackLabelIDs(current: readonly string[], delta: LabelDelta, prev: readonly string[]): string[] {
  const next = current.filter((id) => !delta.add.includes(id));
  for (const id of delta.remove) {
    if (prev.includes(id) && !next.includes(id)) next.push(id);
  }
  return next;
}

export type FreshMessage = {
  id: string;
  gmailMessageID?: string;
  sentAt: string;
  isDraft?: boolean;
  scheduledAt?: string;
  scheduleId?: string;
};

/**
 * Ingest freshness guard. A fetch that started before a reply landed returns
 * a snapshot without it; replace-ingesting that snapshot deleted the reply
 * locally with the history cursor already past it. Preserve existing
 * messages absent from the snapshot when they are newer than everything in
 * it and were first seen locally within the race window. A genuine deletion
 * of an older message still lands: it is neither newer nor recently seen.
 * Local drafts/scheduled sends absent from a Gmail snapshot always stay.
 */
export function preserveFreshMessages<T extends FreshMessage>(
  existing: readonly T[] | undefined,
  incoming: readonly T[],
  firstSeenAt: ReadonlyMap<string, number>,
  conversationID: string,
  now: number,
  raceWindowMs = 2 * 60_000,
): T[] {
  if (!existing || existing.length === 0) return [...incoming];
  const incomingIDs = new Set(incoming.map((m) => m.gmailMessageID ?? m.id));
  const incomingMax = incoming.reduce((max, m) => Math.max(max, Date.parse(m.sentAt) || 0), 0);
  const kept: T[] = [];
  for (const message of existing) {
    const key = message.gmailMessageID ?? message.id;
    if (incomingIDs.has(key)) continue;
    if (!message.gmailMessageID || message.isDraft || message.scheduledAt || message.scheduleId) {
      kept.push(message);
      continue;
    }
    const sentAt = Date.parse(message.sentAt) || 0;
    const seenAt = firstSeenAt.get(`${conversationID}\0${message.gmailMessageID}`);
    if (sentAt > incomingMax && seenAt !== undefined && now - seenAt <= raceWindowMs) kept.push(message);
  }
  if (kept.length === 0) return [...incoming];
  return [...incoming, ...kept].sort(
    (a, b) => (Date.parse(a.sentAt) || 0) - (Date.parse(b.sentAt) || 0) || a.id.localeCompare(b.id),
  );
}

/**
 * Delete-forever / message-delete dispatch. gmailApi.ts has no
 * threads.delete or messages.delete/trash method today; if one appears
 * (deleteThread / deleteMessage / trashMessage), use it. Otherwise report
 * the missing method instead of pretending a re-trash deleted anything.
 */
export type DeleteCapableClient = {
  deleteThread?: (threadID: string) => Promise<void>;
  deleteMessage?: (messageID: string) => Promise<void>;
  trashMessage?: (messageID: string) => Promise<void>;
  batchModifyMessages: (ids: string[], add: string[], remove: string[]) => Promise<void>;
};

export class SyncFixDeleteUnavailableError extends Error {
  constructor(what: string) {
    super(`Gmail ${what} is not available in this build yet, so nothing was deleted in Gmail.`);
    this.name = "SyncFixDeleteUnavailableError";
  }
}

export async function deleteThreadForever(
  client: DeleteCapableClient,
  threadID: string,
  knownMessageIDs: readonly string[],
): Promise<void> {
  if (typeof client.deleteThread === "function") {
    await client.deleteThread(threadID);
    return;
  }
  if (typeof client.deleteMessage === "function" && knownMessageIDs.length > 0) {
    for (const id of knownMessageIDs) await client.deleteMessage(id);
    return;
  }
  throw new SyncFixDeleteUnavailableError("delete forever (threads.delete)");
}

/** Trash one message in Gmail (messages.trash equivalent via label write). */
export async function trashGmailMessage(client: DeleteCapableClient, messageID: string): Promise<void> {
  if (typeof client.trashMessage === "function") {
    await client.trashMessage(messageID);
    return;
  }
  await client.batchModifyMessages([messageID], ["TRASH"], ["INBOX"]);
}

/** Account-switch decision: clear the mailbox when it belongs to someone else. */
export function mailboxBelongsToOtherAccount(
  cacheAccountEmail: string | null | undefined,
  conversationAccountIDs: readonly (string | undefined)[],
  sessionEmail: string,
): boolean {
  const session = sessionEmail.trim().toLowerCase();
  if (cacheAccountEmail && cacheAccountEmail.trim().toLowerCase() !== session) return true;
  if (!cacheAccountEmail) {
    return conversationAccountIDs.some((id) => id && id.trim().toLowerCase() !== session);
  }
  return false;
}
