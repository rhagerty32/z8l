import type { GmailHistoryRecord } from "../../electron/gmailApi.ts";
import type { LabelNames } from "./emailChunks.ts";
import type { IndexStore, WriteResult } from "./store.ts";

export type HistoryOutcome = { needThreads: string[]; result: WriteResult };

/**
 * Apply Gmail history to the index (plan §5.1): additions refetch the thread, deletions drop the
 * message, label changes update labels in place (trash/spam included). Unknown messages refetch.
 */
export function applyHistory(store: IndexStore, records: GmailHistoryRecord[], names: LabelNames): HistoryOutcome {
  const need = new Set<string>();
  const deleted = new Set<string>();
  const result: WriteResult = { removedChunkIds: [], addedChunkIds: [], vectorChunkIds: [] };
  for (const record of records) {
    for (const wrapper of record.messagesDeleted ?? []) {
      const id = wrapper.message?.id;
      if (id) deleted.add(id);
    }
  }
  if (deleted.size) {
    const removed = store.deleteMessages([...deleted]);
    result.removedChunkIds.push(...removed.removedChunkIds);
  }
  for (const record of records) {
    for (const wrapper of record.messagesAdded ?? []) {
      const message = wrapper.message;
      if (!message?.threadId || (message.id && deleted.has(message.id))) continue;
      need.add(message.threadId);
    }
    const labelChange = (change: { message?: { id?: string; threadId?: string }; labelIds?: string[] }, add: boolean) => {
      const id = change.message?.id;
      if (!id || deleted.has(id)) return;
      const labels = change.labelIds ?? [];
      const known = store.applyLabels(id, add ? labels : [], add ? [] : labels, names);
      if (!known && change.message?.threadId) need.add(change.message.threadId);
    };
    for (const change of record.labelsAdded ?? []) labelChange(change, true);
    for (const change of record.labelsRemoved ?? []) labelChange(change, false);
  }
  return { needThreads: [...need], result };
}
