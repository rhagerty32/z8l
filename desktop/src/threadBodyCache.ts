import type { Message } from "./types";
import { blocksThreadPane } from "./threadWarm.ts";

const MAX_THREADS = 4;
const bodies = new Map<string, Message[]>();

function fullBody(list: Message[] | undefined): boolean {
  return !!list && list.length > 0 && !list.some(blocksThreadPane);
}

/** Remember a thread the reader already showed, so the next open does not wait on SQLite. */
export function rememberThreadBody(id: string | null | undefined, list: Message[] | undefined): void {
  if (!id || !fullBody(list)) return;
  bodies.delete(id);
  bodies.set(id, list!);
  while (bodies.size > MAX_THREADS) {
    const oldest = bodies.keys().next().value;
    if (oldest === undefined) break;
    bodies.delete(oldest);
  }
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
