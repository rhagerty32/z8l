import type { Conversation, Message } from "./types.js";

/**
 * One full-body fetch per thread, but never a slow one in front of the user.
 *
 * Before this, a thread already being warmed in the background (j/k prefetch, newest-mail
 * warm) made a click on that thread a no-op: the click's interactive fetch was dropped and
 * the bubble waited for the background fetch to clear the sync queue. Now a caller joins a
 * flight only when that flight runs at the same or a higher priority. A more urgent caller
 * starts its own flight right away.
 */
export class HydrateFlights {
  private flights = new Map<string, { priority: number; promise: Promise<void> }[]>();

  run(key: string, priority: number, start: () => Promise<void>): Promise<void> {
    const list = this.flights.get(key) ?? [];
    // Lower number runs first, so "at least as urgent" is <=.
    const joinable = list.find((flight) => flight.priority <= priority);
    if (joinable) return joinable.promise;
    const entry = { priority, promise: Promise.resolve() };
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
    this.flights.set(key, [...list, entry]);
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
