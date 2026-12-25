/**
 * Thread list after Enter (plan §6.3): local hits first, then Gmail's ids merged after them.
 */
import type { Conversation } from "../types.ts";
import { cacheUncachedThreads, localSearchReady, queryLocalOnce } from "./port.ts";
import { toLocalMail, type RendererMatchInput } from "./toPaletteMail.ts";

export function mergeAfter(first: string[], second: string[]): string[] {
  const seen = new Set(first);
  const out = first.slice();
  for (const id of second) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Conversation ids for `query` from the local index, or [] when local search isn't ready. */
export async function localFirstIds(
  query: string,
  conversations: () => Conversation[],
  isSnoozed: (conversationId: string) => boolean,
  rendererMatch?: Omit<RendererMatchInput, "query">,
): Promise<string[]> {
  if (!localSearchReady()) return [];
  const result = await queryLocalOnce(query, { stage: "final", limit: 200, timeoutMs: 1_500 });
  if (!result) return [];
  const mail = toLocalMail(
    conversations(),
    result.hits,
    result.postFilters,
    isSnoozed,
    rendererMatch ? { query, ...rendererMatch } : undefined,
  );
  cacheUncachedThreads(mail.uncached);
  // Uncached hits keep their place: the list shows them as soon as their
  // metadata arrives — except rendererMatch hits, which are unvalidated
  // until that metadata lands and mailMatches can run. Those are fetched
  // above but not shown; Gmail's own results include them if they truly match.
  const keep = new Set(mail.conversations.map((entry) => entry.conversation.id));
  const uncached = result.postFilters?.rendererMatch ? new Set<string>() : new Set(mail.uncached);
  return result.hits.filter((hit) => keep.has(hit.conversationId) || uncached.has(hit.gmailThreadId)).map((hit) => hit.conversationId);
}
