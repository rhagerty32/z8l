import { useSyncExternalStore } from "react";
import { draftHasUserBody } from "./draftUserContent.ts";

/**
 * Reply draft text lives here, not in the global app store.
 *
 * A keystroke in the reply editor used to rewrite `state.draftByThread`, which re-rendered the whole app.
 * Now the editor keeps its own state and calls `edit()`: the text is written to memory and to
 * storage right away (so a crash keeps the latest keystroke), and subscribers hear about it only
 * when something outside the editor changes it (`set`, `clear`) or when the draft flips between
 * empty and not empty. Gmail sync stays on its own slower interval.
 */

export const REPLY_DRAFTS_STORAGE_KEY = "z8l.replyDrafts.v1";
/** Local disk write. 0 means each edit lands in storage immediately. */
export const REPLY_DRAFT_SAVE_DELAY_MS = 0;
/** Saved drafts older than this are dropped at load, so storage doesn't collect dead threads. */
export const REPLY_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type ReplyDraftExternal = { html: string; rev: number };

type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void };

type TimerApi = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export type ReplyDraftStoreOptions = {
  storage?: StorageLike | null;
  delayMs?: number;
  now?: () => number;
  timers?: TimerApi;
};

/** Cheap emptiness test: no DOM parse, so it is safe to run on every keystroke. Signatures do not count. */
export function draftHasText(html: string): boolean {
  return draftHasUserBody(html);
}

export function createReplyDraftStore(options: ReplyDraftStoreOptions = {}) {
  const storage = options.storage ?? null;
  const delayMs = options.delayMs ?? REPLY_DRAFT_SAVE_DELAY_MS;
  const now = options.now ?? Date.now;
  const timers: TimerApi = options.timers ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };

  const drafts = new Map<string, string>();
  const savedAt = new Map<string, number>();
  const externals = new Map<string, ReplyDraftExternal>();
  const hasTextById = new Map<string, boolean>();
  const externalListeners = new Map<string, Set<() => void>>();
  const textListeners = new Map<string, Set<() => void>>();
  const changeListeners = new Set<(id: string) => void>();
  let saveTimer: unknown = null;
  let saveCount = 0;

  function load() {
    if (!storage) return;
    try {
      const raw = storage.getItem(REPLY_DRAFTS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, { html?: unknown; at?: unknown }>;
      const cutoff = now() - REPLY_DRAFT_MAX_AGE_MS;
      for (const [id, entry] of Object.entries(parsed)) {
        if (!entry || typeof entry.html !== "string" || !draftHasText(entry.html)) continue;
        const at = typeof entry.at === "number" ? entry.at : now();
        if (at < cutoff) continue;
        drafts.set(id, entry.html);
        savedAt.set(id, at);
        hasTextById.set(id, true);
        externals.set(id, { html: entry.html, rev: 0 });
      }
    } catch {
      /* ignore a corrupt save */
    }
  }

  function writeNow() {
    saveTimer = null;
    if (!storage) return;
    const out: Record<string, { html: string; at: number }> = {};
    for (const [id, html] of drafts) {
      if (!draftHasText(html)) continue;
      out[id] = { html, at: savedAt.get(id) ?? now() };
    }
    try {
      storage.setItem(REPLY_DRAFTS_STORAGE_KEY, JSON.stringify(out));
      saveCount += 1;
    } catch {
      /* storage full or unavailable */
    }
  }

  function scheduleSave() {
    if (!storage) return;
    if (delayMs <= 0) {
      if (saveTimer !== null) {
        timers.clear(saveTimer);
        saveTimer = null;
      }
      writeNow();
      return;
    }
    if (saveTimer !== null) timers.clear(saveTimer);
    saveTimer = timers.set(writeNow, delayMs);
  }

  function note(id: string) {
    for (const listener of [...changeListeners]) listener(id);
  }

  function emit(map: Map<string, Set<() => void>>, id: string) {
    const set = map.get(id);
    if (!set) return;
    for (const listener of [...set]) listener();
  }

  function subscribeIn(map: Map<string, Set<() => void>>, id: string, listener: () => void) {
    let set = map.get(id);
    if (!set) {
      set = new Set();
      map.set(id, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) map.delete(id);
    };
  }

  function updateHasText(id: string, html: string) {
    const next = draftHasText(html);
    if ((hasTextById.get(id) ?? false) === next) return;
    hasTextById.set(id, next);
    emit(textListeners, id);
  }

  load();

  return {
    get(id: string): string {
      return drafts.get(id) ?? "";
    },
    hasText(id: string): boolean {
      return hasTextById.get(id) ?? false;
    },
    /** The editor typed. Nothing re-renders unless the draft just became empty or non-empty. */
    edit(id: string, html: string) {
      if ((drafts.get(id) ?? "") === html) return;
      if (html) drafts.set(id, html);
      else drafts.delete(id);
      savedAt.set(id, now());
      updateHasText(id, html);
      scheduleSave();
      note(id);
    },
    /** Something other than the editor replaced the draft (AI reply, restore after a failed send). */
    set(id: string, html: string) {
      if ((drafts.get(id) ?? "") === html) return;
      if (html) drafts.set(id, html);
      else drafts.delete(id);
      savedAt.set(id, now());
      const prev = externals.get(id);
      externals.set(id, { html, rev: (prev?.rev ?? 0) + 1 });
      updateHasText(id, html);
      emit(externalListeners, id);
      scheduleSave();
      note(id);
    },
    clear(id: string) {
      if (!drafts.has(id) && !externals.get(id)?.html) return;
      drafts.delete(id);
      savedAt.delete(id);
      const prev = externals.get(id);
      externals.set(id, { html: "", rev: (prev?.rev ?? 0) + 1 });
      updateHasText(id, "");
      emit(externalListeners, id);
      scheduleSave();
      note(id);
    },
    /** Snapshot for `useSyncExternalStore`: the same object until `set` or `clear` runs. */
    getExternal(id: string): ReplyDraftExternal {
      let value = externals.get(id);
      if (!value) {
        value = { html: drafts.get(id) ?? "", rev: 0 };
        externals.set(id, value);
      }
      return value;
    },
    subscribeExternal(id: string, listener: () => void) {
      return subscribeIn(externalListeners, id, listener);
    },
    subscribeHasText(id: string, listener: () => void) {
      return subscribeIn(textListeners, id, listener);
    },
    /** Every edit, replace, and clear. Does not drive a React render. */
    subscribeChange(listener: (id: string) => void) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    /** Write pending changes now. Called when the window hides or closes. */
    flush() {
      if (saveTimer === null) return;
      timers.clear(saveTimer);
      writeNow();
    },
    get saveCount() {
      return saveCount;
    },
  };
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export const replyDrafts = createReplyDraftStore({ storage: browserStorage() });

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => replyDrafts.flush());
  window.addEventListener("beforeunload", () => replyDrafts.flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") replyDrafts.flush();
  });
}

export function getReplyDraft(id: string): string {
  return replyDrafts.get(id);
}

/** Replace a draft from outside the editor, and tell the editor. */
export function setReplyDraft(id: string, html: string) {
  replyDrafts.set(id, html);
}

export function clearReplyDraftText(id: string) {
  replyDrafts.clear(id);
}

export function useReplyDraftExternal(id: string): ReplyDraftExternal {
  return useSyncExternalStore(
    (listener) => replyDrafts.subscribeExternal(id, listener),
    () => replyDrafts.getExternal(id),
    () => replyDrafts.getExternal(id),
  );
}

export function useReplyDraftHasText(id: string): boolean {
  return useSyncExternalStore(
    (listener) => replyDrafts.subscribeHasText(id, listener),
    () => replyDrafts.hasText(id),
    () => replyDrafts.hasText(id),
  );
}
