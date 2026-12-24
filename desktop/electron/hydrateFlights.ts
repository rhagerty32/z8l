import type { PriorityValue } from "./gmailQuota.js";
import type { Conversation, Message } from "./types.js";

/**
 * One full-body fetch per thread.
 *
 * A click on a thread already being warmed in the background joins that flight
 * and promotes the queued limiter job to interactive, so Gmail sees one
 * 120-unit `threads.get` instead of two. A more urgent caller that finds no
 * in-flight fetch starts its own.
 */
export class HydrateFlights {
  private flights = new Map<
    string,
    { priority: PriorityValue; promise: Promise<void>; onPromote?: (priority: PriorityValue) => void }[]
  >();

  run(
    key: string,
    priority: PriorityValue,
    start: () => Promise<void>,
    onPromote?: (priority: PriorityValue) => void,
  ): Promise<void> {
    const list = this.flights.get(key) ?? [];
    const existing = list[0];
    if (existing) {
      if (priority < existing.priority) {
        existing.priority = priority;
        existing.onPromote?.(priority);
      }
      return existing.promise;
    }
    const entry = { priority, promise: Promise.resolve(), onPromote };
    entry.promise = (async () => {
      try {
        await start();
      } finally {
        const current = this.flights.get(key) ?? [];
        const rest = current.filter((flight) => flight !== entry);
        if (rest.length) this.flights.set(key, rest);
        else this.flights.delete(key);
      }
    })();
    this.flights.set(key, [entry]);
    return entry.promise;
  }

  /** Any running fetch for `key`, most urgent first. */
  any(key: string): Promise<void> | undefined {
    const list = this.flights.get(key);
    if (!list?.length) return undefined;
    return [...list].sort((a, b) => a.priority - b.priority)[0]!.promise;
  }

  /** True while any fetch for `key` is running. */
  has(key: string): boolean {
    return (this.flights.get(key)?.length ?? 0) > 0;
  }
}

/**
 * Newest inbox threads whose latest messages are still only Gmail's snippet. Warming these
 * in the background means a new message usually has its full body before it is opened.
 */
export function newestPartialInboxThreads(
  conversations: readonly Conversation[],
  messages: Readonly<Record<string, readonly Message[] | undefined>>,
  limit: number,
  only?: ReadonlySet<string>,
): string[] {
  if (limit <= 0) return [];
  return conversations
    .filter((conversation) => !only || only.has(conversation.id))
    .filter((conversation) => conversation.mailbox === "inbox" && !conversation.forkParentID)
    .filter((conversation) => (messages[conversation.id] ?? []).some((message) => message.isPartial))
    .sort((a, b) => (Date.parse(b.lastMessageAt) || 0) - (Date.parse(a.lastMessageAt) || 0))
    .slice(0, limit)
    .map((conversation) => conversation.id);
}
