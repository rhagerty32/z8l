import { useSyncExternalStore } from "react";
import { pushActionToast } from "./actionToast.ts";

/**
 * Your reactions on messages. Gmail has no reaction API, so these stay on this Mac: they are saved per
 * message id in localStorage and never sent as mail. A click shows the chip at once, then saves. If the
 * save fails the chip goes back to how it was and a toast offers Retry.
 */
export const REACTIONS_KEY = "z8l-message-reactions";
/** Messages kept. The oldest reacted message drops off first. */
export const REACTIONS_CAP = 2000;

export type ReactionMap = Readonly<Record<string, readonly string[]>>;
export type ReactionPersist = (map: ReactionMap) => void | Promise<void>;

const EMPTY: readonly string[] = Object.freeze([]);

/** Adds the emoji at the end, or takes it off when it is already there. */
export function toggleReactionList(list: readonly string[], emoji: string): string[] {
  return list.includes(emoji) ? list.filter((item) => item !== emoji) : [...list, emoji];
}

/** The map with one emoji toggled on one message. Empty messages are dropped, the newest stays last. */
export function toggleReactionIn(map: ReactionMap, messageID: string, emoji: string, cap = REACTIONS_CAP): ReactionMap {
  const next: Record<string, readonly string[]> = { ...map };
  const list = toggleReactionList(map[messageID] ?? EMPTY, emoji);
  delete next[messageID];
  if (list.length) next[messageID] = list;
  const ids = Object.keys(next);
  for (const id of ids.slice(0, Math.max(0, ids.length - cap))) delete next[id];
  return next;
}

export function parseReactions(raw: string | null): ReactionMap {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: Record<string, readonly string[]> = {};
    for (const [id, list] of Object.entries(value as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const clean = [...new Set(list.filter((item): item is string => typeof item === "string" && item.length > 0))];
      if (clean.length) out[id] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

function readStored(): ReactionMap {
  try {
    return parseReactions(globalThis.localStorage?.getItem(REACTIONS_KEY) ?? null);
  } catch {
    return {};
  }
}

const writeStored: ReactionPersist = (map) => {
  // Throws on a full or blocked store, which rolls the click back.
  globalThis.localStorage.setItem(REACTIONS_KEY, JSON.stringify(map));
};

let state: ReactionMap | null = null;
let persist: ReactionPersist = writeStored;
const listeners = new Set<() => void>();

function current(): ReactionMap {
  if (!state) state = readStored();
  return state;
}

function commit(next: ReactionMap) {
  state = next;
  for (const listener of listeners) listener();
}

export function getMessageReactions(messageID: string): readonly string[] {
  return current()[messageID] ?? EMPTY;
}

export function subscribeMessageReactions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMessageReactions(messageID: string): readonly string[] {
  return useSyncExternalStore(
    subscribeMessageReactions,
    () => getMessageReactions(messageID),
    () => EMPTY,
  );
}

/**
 * Toggle one reaction. The chip updates before the save; a failed save undoes only this toggle (so a
 * second click made meanwhile is kept) and shows a toast with Retry. Resolves true when it saved.
 */
export async function toggleMessageReaction(messageID: string, emoji: string): Promise<boolean> {
  if (!messageID || !emoji) return false;
  const adding = !getMessageReactions(messageID).includes(emoji);
  const next = toggleReactionIn(current(), messageID, emoji);
  commit(next);
  try {
    await persist(next);
    return true;
  } catch {
    const has = getMessageReactions(messageID).includes(emoji);
    if (has === adding) commit(toggleReactionIn(current(), messageID, emoji));
    pushActionToast({
      verb: adding ? `Couldn't add ${emoji}` : `Couldn't remove ${emoji}`,
      undoable: false,
      tone: "error",
      action: { label: "Retry", run: () => void toggleMessageReaction(messageID, emoji) },
    });
    return false;
  }
}

/** Tests: swap the save step and start from a clean map. */
export function resetMessageReactionsForTest(options: { persist?: ReactionPersist; initial?: ReactionMap } = {}) {
  persist = options.persist ?? writeStored;
  state = options.initial ?? {};
  listeners.clear();
}
