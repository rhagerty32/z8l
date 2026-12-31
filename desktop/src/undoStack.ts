export const UNDO_STACK_LIMIT = 50;

export type UndoEntry = {
  key?: string;
  /** Pairs the entry with the toast that offered Undo. */
  toastId?: string;
  label: string;
  /** Keep the undo step, but do not show a toast. */
  silent?: boolean;
  count?: number;
  /** Toast lifetime. Send undo uses the undo-send window. */
  ttlMs?: number;
  /** Progress bar on the toast (send undo counts down its window). */
  toastProgress?: "indeterminate" | "countdown";
  toastProgressMs?: number;
  undo: () => void;
  redo: () => void;
};

/** One bulk gesture becomes a single undo step with a summed count. */
export function mergeUndoEntries(entries: UndoEntry[]): UndoEntry | null {
  if (entries.length === 0) return null;
  const count = entries.reduce((sum, entry) => sum + (entry.count ?? 1), 0);
  if (entries.length === 1) return { ...entries[0], count };
  const label = entries.every((entry) => entry.label === entries[0]!.label) ? entries[0]!.label : "Updated";
  const keys = entries.map((entry) => entry.key).filter((key): key is string => Boolean(key));
  const ttlMs = entries.reduce<number | undefined>(
    (max, entry) => (entry.ttlMs == null ? max : Math.max(max ?? 0, entry.ttlMs)),
    undefined,
  );
  return {
    key: keys.length === 1 ? keys[0] : undefined,
    label,
    count,
    ttlMs,
    silent: entries.every((entry) => entry.silent),
    undo() {
      for (let i = entries.length - 1; i >= 0; i -= 1) entries[i]!.undo();
    },
    redo() {
      for (const entry of entries) entry.redo();
    },
  };
}

export function createUndoStack(limit = UNDO_STACK_LIMIT) {
  let past: UndoEntry[] = [];
  let future: UndoEntry[] = [];

  return {
    push(entry: UndoEntry) {
      past = [...past, entry].slice(-Math.max(1, limit));
      future = [];
    },
    undo(): UndoEntry | null {
      const entry = past.at(-1);
      if (!entry) return null;
      past = past.slice(0, -1);
      future = [...future, entry];
      entry.undo();
      return entry;
    },
    redo(): UndoEntry | null {
      const entry = future.at(-1);
      if (!entry) return null;
      future = future.slice(0, -1);
      past = [...past, entry];
      entry.redo();
      return entry;
    },
    undoByToast(toastId: string): UndoEntry | null {
      if (!toastId) return null;
      let index = -1;
      for (let i = past.length - 1; i >= 0; i -= 1) {
        if (past[i]?.toastId === toastId) {
          index = i;
          break;
        }
      }
      if (index < 0) return null;
      if (index === past.length - 1) {
        const entry = past[index]!;
        past = past.slice(0, -1);
        future = [...future, entry];
        entry.undo();
        return entry;
      }
      const entry = past[index]!;
      past = past.filter((_, i) => i !== index);
      future = [];
      entry.undo();
      return entry;
    },
    drop(key: string): UndoEntry[] {
      if (!key) return [];
      const dropped = [...past, ...future].filter((entry) => entry.key === key);
      past = past.filter((entry) => entry.key !== key);
      future = future.filter((entry) => entry.key !== key);
      return dropped;
    },
    peekUndo(): UndoEntry | null {
      return past.at(-1) ?? null;
    },
    peekRedo(): UndoEntry | null {
      return future.at(-1) ?? null;
    },
    clear() {
      past = [];
      future = [];
    },
  };
}
