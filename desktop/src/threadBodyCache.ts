import type { Message } from "./types";
import { blocksThreadPane } from "./threadWarm.ts";

/** Prefetched and recently opened bodies kept in the renderer so a click paints without IPC. */
export const THREAD_BODY_CACHE_MAX = 64;

const bodies = new Map<string, Message[]>();
/** Viewport ids that newest-inbox warming must not evict. */
const protectedIds = new Set<string>();

function fullBody(list: Message[] | undefined): boolean {
  return !!list && list.length > 0 && !list.some(blocksThreadPane);
}

function newestMessage(list: Message[]): Message | undefined {
  return list[list.length - 1];
}

/** Snippet/partial deltas must not wipe a cached full body unless the thread actually changed. */
function snippetInvalidatesCache(cached: Message[], incoming: Message[]): boolean {
  if (incoming.length !== cached.length) return true;
  const next = newestMessage(incoming);
  const prev = newestMessage(cached);
  if (next?.id !== prev?.id) return true;
  if (next?.sentAt !== prev?.sentAt) return true;
  return false;
}

function evictOverflow(): void {
  while (bodies.size > THREAD_BODY_CACHE_MAX) {
    let victim: string | undefined;
    for (const id of bodies.keys()) {
      if (!protectedIds.has(id)) {
        victim = id;
        break;
      }
    }
    if (victim === undefined) break;
    bodies.delete(victim);
  }
}

/** Remember a thread the reader already showed, so the next open does not wait on SQLite. */
export function rememberThreadBody(id: string | null | undefined, list: Message[] | undefined): void {
  if (!id || !fullBody(list)) return;
  bodies.delete(id);
  bodies.set(id, list!);
  evictOverflow();
}

export function forgetThreadBody(id: string): void {
  bodies.delete(id);
}

/**
 * Pin currently visible viewport threads so newest-inbox warming cannot evict them.
 * An empty list clears the pin set.
 */
export function protectThreadBodies(ids: readonly string[]): void {
  protectedIds.clear();
  for (const id of ids) {
    if (id) protectedIds.add(id);
  }
  evictOverflow();
}

export function peekThreadBody(id: string): Message[] | undefined {
  return bodies.get(id);
}

export function threadBodyCached(id: string): boolean {
  return fullBody(bodies.get(id));
}

export function cachedThreadBody(id: string): Message[] | undefined {
  const hit = bodies.get(id);
  if (!hit) return undefined;
  bodies.delete(id);
  bodies.set(id, hit);
  return hit;
}

/** The list to put on screen. Prefer the full body already in memory. */
export function messagesForOpenThread(current: Message[] | undefined, id: string): Message[] | undefined {
  if (fullBody(current)) return current;
  return cachedThreadBody(id) ?? current;
}

export function threadBodyReady(list: Message[] | undefined): boolean {
  return fullBody(list);
}

/**
 * Fold incoming bodies into the LRU. A full body is remembered. A snippet (or empty
 * list) only drops a cached full body when the message set actually changed — a
 * stale snippet read must not wipe a thread the user can already open.
 */
export function ingestThreadBodies(
  messages: Readonly<Record<string, Message[] | undefined>>,
  oldestFirst?: readonly string[],
): void {
  const ids = oldestFirst ?? Object.keys(messages);
  for (const id of ids) {
    const list = messages[id];
    if (threadBodyReady(list)) rememberThreadBody(id, list);
    else if (list) {
      const cached = bodies.get(id);
      if (cached && fullBody(cached) && snippetInvalidatesCache(cached, list)) forgetThreadBody(id);
    }
  }
}

export function clearThreadBodies(): void {
  bodies.clear();
  protectedIds.clear();
}
