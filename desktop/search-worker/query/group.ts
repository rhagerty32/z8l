import type { Hit } from "../protocol.ts";
import type { ChunkHit } from "./fts.ts";

export type ScoredChunk = ChunkHit & { matchedBy: Hit["matchedBy"] };

/** Promotional and automated mail ranks lower when it ties with a person's mail (plan §4.3.5). */
export const AUTOMATED_MULTIPLIER = 0.7;

/**
 * Chunks → threads (plan §4.3.4): thread score = best chunk + 0.25 × second best. Recency only
 * breaks ties. `matchedBy` is the union over the thread's chunks.
 */
export function groupThreads(chunks: ScoredChunk[], options: { limit: number; demoteAutomated?: boolean }): Hit[] {
  type Group = { best: ScoredChunk; second: number; exact: boolean; semantic: boolean; sentAt: number };
  const groups = new Map<string, Group>();
  for (const chunk of chunks) {
    const exact = chunk.matchedBy !== "semantic";
    const semantic = chunk.matchedBy !== "exact";
    const group = groups.get(chunk.threadId);
    if (!group) {
      groups.set(chunk.threadId, { best: chunk, second: 0, exact, semantic, sentAt: chunk.sentAt });
      continue;
    }
    group.exact ||= exact;
    group.semantic ||= semantic;
    group.sentAt = Math.max(group.sentAt, chunk.sentAt);
    if (chunk.score > group.best.score) {
      group.second = group.best.score;
      group.best = chunk;
    } else if (chunk.score > group.second) {
      group.second = chunk.score;
    }
  }
  const hits: Hit[] = [];
  for (const group of groups.values()) {
    let score = group.best.score + 0.25 * group.second;
    if (options.demoteAutomated && group.best.automated) score *= AUTOMATED_MULTIPLIER;
    hits.push({
      conversationId: group.best.conversationId,
      gmailThreadId: group.best.threadId,
      score,
      matchedBy: group.exact && group.semantic ? "both" : group.semantic ? "semantic" : "exact",
      snippet: group.best.snippet,
      sentAt: group.sentAt,
      source: group.best.source,
      filename: group.best.filename,
    });
  }
  hits.sort((a, b) => b.score - a.score || b.sentAt - a.sentAt);
  return hits.slice(0, options.limit);
}
