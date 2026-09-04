export const UNDO_STACK_LIMIT = 50;

export type UndoEntry = {
  key?: string;
  label: string;
  undo: () => void;
  redo: () => void;
};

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
    drop(key: string) {
      if (!key) return;
      past = past.filter((entry) => entry.key !== key);
      future = future.filter((entry) => entry.key !== key);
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
