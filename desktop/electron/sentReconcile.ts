/**
 * Sent is a message label. `threads.list` skips mail that `messages.list?q=in:sent` still returns,
 * and a threads.get that runs a moment after the send often omits the new message. Callers must
 * not treat that short read as the whole thread.
 */

export type SentRow = { messageId: string; threadId: string };

/** Newest thread first. A later row for the same thread is an older message, so it does not count. */
export function threadsMissingSentMessages(
  rows: readonly SentRow[],
  knownMessageIDs: ReadonlySet<string>,
): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const threadId = row.threadId || row.messageId;
    if (!threadId || !row.messageId || seen.has(threadId)) continue;
    seen.add(threadId);
    if (!knownMessageIDs.has(row.messageId)) missing.push(threadId);
  }
  return missing;
}

/** Thread ids in Gmail's newest-first order, one id per thread. */
export function sentThreadOrder(rows: readonly SentRow[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const threadId = row.threadId || row.messageId;
    if (!threadId || seen.has(threadId)) continue;
    seen.add(threadId);
    ids.push(threadId);
  }
  return ids;
}

/**
 * Threads whose fetch does not yet contain a message history or the Sent list just named.
 * Those stay parked. Writing the short thread would drop the message for good.
 */
export function withheldThreadIDs(
  threads: readonly { id: string; messages?: { id?: string }[] }[],
  required: ReadonlyMap<string, readonly string[]>,
): string[] {
  const held: string[] = [];
  for (const thread of threads) {
    const need = required.get(thread.id);
    if (!need || need.length === 0) continue;
    const have = new Set((thread.messages ?? []).map((message) => message.id).filter((id): id is string => Boolean(id)));
    if (need.some((id) => !have.has(id))) held.push(thread.id);
  }
  return held;
}
