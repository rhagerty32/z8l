/**
 * Registry of live composers with a coalesced (not yet emitted) draft edit.
 * Anything that parks, closes, or sends a draft from outside the composer —
 * pagehide, the compose Close button, app quit paths — flushes first, so the
 * last keystrokes are in the store before the draft is read.
 */

type FlushEntry = {
  flush: () => void;
  cancel: () => void;
};

const entries = new Set<FlushEntry>();

export function registerComposerFlush(entry: FlushEntry): () => void {
  entries.add(entry);
  return () => entries.delete(entry);
}

/** Emit every pending composer edit now. */
export function flushComposers(): void {
  for (const entry of [...entries]) entry.flush();
}

/** Drop pending composer edits (discard: the draft is going away anyway). */
export function cancelComposerFlushes(): void {
  for (const entry of [...entries]) entry.cancel();
}
