import { useSyncExternalStore } from "react";
import type { Hashes } from "./attachmentDedupe.ts";

/**
 * Content hashes the renderer knows about, keyed `gmailMessageID|partKey`. The main process keeps the
 * durable copy in SQLite; this is the in-memory view the thread reads. Hashes only ever get added.
 */
let hashes: Hashes = {};
const listeners = new Set<() => void>();

export function getAttachmentHashes(): Hashes {
  return hashes;
}

export function mergeAttachmentHashes(next: Record<string, string> | null | undefined): void {
  if (!next) return;
  let merged: Record<string, string> | null = null;
  for (const [key, value] of Object.entries(next)) {
    if (!value || hashes[key] === value) continue;
    merged ??= { ...hashes };
    merged[key] = value;
  }
  if (!merged) return;
  hashes = merged;
  for (const listener of listeners) listener();
}

export function subscribeAttachmentHashes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAttachmentHashes(): Hashes {
  return useSyncExternalStore(subscribeAttachmentHashes, getAttachmentHashes, getAttachmentHashes);
}

/** Test hook. */
export function resetAttachmentHashes(): void {
  hashes = {};
  for (const listener of listeners) listener();
}
