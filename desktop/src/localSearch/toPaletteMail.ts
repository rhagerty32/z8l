/**
 * Local hits → the conversations the existing palette rows and thread list already render
 * (plan §6.1, §6.4). Applies the z8l-only post-filters (is:pinned, in:snoozed) and collects hits
 * whose thread the renderer hasn't cached yet.
 */
import { mailMatches, type MailSearchScope } from "../mailSearch.ts";
import type { Conversation, GmailLabel, Message, Person } from "../types.ts";
import type { Hit, PostFilters } from "./port.ts";

const byIdCache = new WeakMap<Conversation[], Map<string, Conversation>>();

function conversationsById(conversations: Conversation[]): Map<string, Conversation> {
  let map = byIdCache.get(conversations);
  if (!map) {
    map = new Map(conversations.map((conversation) => [conversation.id, conversation]));
    byIdCache.set(conversations, map);
  }
  return map;
}

export type LocalMail = {
  /** In rank order, cached and passing the post-filters. */
  conversations: { conversation: Conversation; hit: Hit }[];
  /** Gmail thread ids of hits the renderer has never cached, in rank order. */
  uncached: string[];
};

/** Cache the renderer needs to run `mailMatches` for operators FTS cannot evaluate. */
export type RendererMatchInput = {
  query: string;
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  labels: GmailLabel[];
  selfEmails: string[];
};

export function toLocalMail(
  conversations: Conversation[],
  hits: Hit[],
  postFilters: PostFilters | undefined,
  isSnoozed: (conversationId: string) => boolean,
  rendererMatch?: RendererMatchInput,
): LocalMail {
  const byId = conversationsById(conversations);
  const out: LocalMail = { conversations: [], uncached: [] };
  const canMatch = Boolean(postFilters?.rendererMatch && rendererMatch?.query);
  for (const hit of hits) {
    const conversation = byId.get(hit.conversationId);
    if (!conversation) {
      // Pinned and snoozed are local state; an uncached thread can't be either.
      // rendererMatch hits stay uncached so the caller can fetch them, then filter.
      if (!postFilters?.pinned && !postFilters?.snoozed) out.uncached.push(hit.gmailThreadId);
      continue;
    }
    if (postFilters?.pinned && !conversation.pinnedAt) continue;
    if (postFilters?.snoozed && !isSnoozed(conversation.id)) continue;
    // A rendererMatch query (cc:/before:/larger:/negated ops/…) can only be
    // validated by mailMatches. Without the matcher input the hit is
    // unvalidated and must not union in ahead of Gmail's exact results.
    if (postFilters?.rendererMatch && !canMatch) continue;
    if (canMatch && rendererMatch) {
      const scope: MailSearchScope = {
        people: rendererMatch.people,
        labels: rendererMatch.labels,
        selfEmails: rendererMatch.selfEmails,
        snoozed: isSnoozed(conversation.id),
      };
      if (!mailMatches(conversation, rendererMatch.messages[conversation.id] ?? [], scope, rendererMatch.query)) continue;
    }
    out.conversations.push({ conversation, hit });
  }
  return out;
}

/**
 * `final` replaces `exact` without moving the row under the cursor: hits up to and including the
 * anchored conversation keep their order, the rest follow in the new order (plan §2.1.5).
 */
export function stableMerge(previous: Hit[], next: Hit[], anchorConversationId: string | null): Hit[] {
  if (!anchorConversationId) return next;
  const cut = previous.findIndex((hit) => hit.conversationId === anchorConversationId);
  if (cut < 0) return next;
  const head = previous.slice(0, cut + 1);
  const seen = new Set(head.map((hit) => hit.conversationId));
  const nextById = new Map(next.map((hit) => [hit.conversationId, hit]));
  return [...head.map((hit) => nextById.get(hit.conversationId) ?? hit), ...next.filter((hit) => !seen.has(hit.conversationId))];
}
