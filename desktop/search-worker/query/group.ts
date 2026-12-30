import type { Hit } from "../protocol.ts";
import type { ChunkHit } from "./fts.ts";

export type ScoredChunk = ChunkHit & { matchedBy: Hit["matchedBy"] };

/** Promotional and automated mail ranks lower when it ties with a person's mail (plan §4.3.5). */
export const AUTOMATED_MULTIPLIER = 0.7;

/** Recency: score halves every 180 days of age, floored so old exact matches still surface. */
export const RECENCY_HALF_LIFE_DAYS = 180;
export const RECENCY_FLOOR = 0.55;
export function recencyMultiplier(sentAt: number, now: number): number {
  const ageDays = Math.max(0, (now - sentAt) / 86_400_000);
  return Math.max(RECENCY_FLOOR, Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS));
}

/** Starred / important / pinned threads are ones the user marked; small bounded boost. */
export const ENGAGEMENT_MULTIPLIER = 1.15;
export function engagementMultiplier(labelIds: string | undefined): number {
  if (!labelIds) return 1;
  return / (STARRED|IMPORTANT) /.test(` ${labelIds} `) ? ENGAGEMENT_MULTIPLIER : 1;
}

/** Sender affinity from inbound volume: log-scaled, bounded 1.0–1.3. */
export const AFFINITY_MAX = 1.3;
export function affinityMultiplier(inboundCount: number): number {
  if (inboundCount <= 1) return 1;
  return Math.min(AFFINITY_MAX, 1 + Math.log10(inboundCount) * 0.12);
}

/** Click feedback: each past click adds, decayed with a 90-day half-life, bounded. */
export const CLICK_MAX = 1.45;
export function clickMultiplier(decayedClicks: number): number {
  return Math.min(CLICK_MAX, 1 + Math.max(0, decayedClicks) * 0.15);
}
export function decayedClickWeight(clickedAt: number, now: number): number {
  const ageDays = Math.max(0, (now - clickedAt) / 86_400_000);
  return Math.pow(0.5, ageDays / 90);
}

/** A sender the query named ("dakota invoice"): strong but bounded, never a hard filter. */
export const NAMED_SENDER_MULTIPLIER = 1.5;

export type RankingSignals = {
  /** from_addr (lowercase) the query appears to name; boosted, not filtered to. */
  namedSenders?: Set<string>;
  now?: number;
  /** from_addr (lowercase) -> inbound message count. */
  senderInbound?: Map<string, number>;
  /** gmail_thread_id -> decayed click weight. */
  threadClicks?: Map<string, number>;
  /** from_addr (lowercase) -> decayed click weight. */
  senderClicks?: Map<string, number>;
};

/**
 * Chunks → threads (plan §4.3.4): thread score = best chunk + 0.25 × second best. Recency only
 * breaks ties. `matchedBy` is the union over the thread's chunks.
 */
export function groupThreads(
  chunks: ScoredChunk[],
  options: { limit: number; demoteAutomated?: boolean; signals?: RankingSignals },
): Hit[] {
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
    const signals = options.signals;
    if (signals) {
      const now = signals.now ?? Date.now();
      score *= recencyMultiplier(group.sentAt, now);
      score *= engagementMultiplier(group.best.labelIds);
      const from = group.best.fromAddr?.toLowerCase();
      if (from && signals.senderInbound) score *= affinityMultiplier(signals.senderInbound.get(from) ?? 0);
      if (signals.threadClicks) score *= clickMultiplier(signals.threadClicks.get(group.best.threadId) ?? 0);
      if (from && signals.senderClicks) score *= clickMultiplier(signals.senderClicks.get(from) ?? 0) ** 0.5;
      if (from && signals.namedSenders?.has(from)) score *= NAMED_SENDER_MULTIPLIER;
    }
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
