import type { Message } from "./types";
import { blocksThreadPane } from "./threadWarm.ts";

/** Prefetched and recently opened bodies kept in the renderer so a click paints without IPC. */
export const THREAD_BODY_CACHE_MAX = 32;

const bodies = new Map<string, Message[]>();

function fullBody(list: Message[] | undefined): boolean {
  return !!list && list.length > 0 && !list.some(blocksThreadPane);
}

/** Remember a thread the reader already showed, so the next open does not wait on SQLite. */
export function rememberThreadBody(id: string | null | undefined, list: Message[] | undefined): void {
  if (!id || !fullBody(list)) return;
  bodies.delete(id);
  bodies.set(id, list!);
  while (bodies.size > THREAD_BODY_CACHE_MAX) {
    const oldest = bodies.keys().next().value;
    if (oldest === undefined) break;
    bodies.delete(oldest);
  }
}

export function forgetThreadBody(id: string): void {
  bodies.delete(id);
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
 * Fold incoming bodies into the LRU. A full body is remembered; a snippet (or empty
 * list) drops a stale full body so a later prefetch can refill it.
 */
export function ingestThreadBodies(
  messages: Readonly<Record<string, Message[] | undefined>>,
  oldestFirst?: readonly string[],
): void {
  const ids = oldestFirst ?? Object.keys(messages);
  for (const id of ids) {
    const list = messages[id];
    if (threadBodyReady(list)) rememberThreadBody(id, list);
    else if (list) forgetThreadBody(id);
  }
}

export function clearThreadBodies(): void {
  bodies.clear();
}
