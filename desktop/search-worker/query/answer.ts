/**
 * Answer mode: an extractive answer composed from the top hits' own text,
 * with citations that open the thread. No external calls, no invented text:
 * every sentence is quoted from a chunk, and when nothing scores confidently
 * the answer is absent rather than padded.
 */
import type { SearchAnswer } from "../protocol.ts";

export type AnswerSource = {
  conversationId: string;
  gmailThreadId: string;
  subject: string;
  fromName: string;
  fromAddr?: string;
  sentAt: number;
  text: string;
};

const QUESTION_RE = /^(who|what|when|where|why|how|which|did|does|is|are|was|were|can|could)\b/i;
const STOP = new Set("the a an and or of to in for on with from is are was were did does what when where who how which that this it its at by be as".split(" "));

export function looksLikeQuestion(q: string): boolean {
  const trimmed = q.trim();
  return trimmed.endsWith("?") || QUESTION_RE.test(trimmed);
}

function queryTerms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)))];
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 30 && s.length <= 320);
}

/**
 * Compose from up to 3 sources. A sentence must contain at least half the
 * query terms (or 2, whichever is smaller) to be quoted. Returns null when
 * the query is not a question and no sentence is a strong match.
 */
export function composeAnswer(q: string, sources: AnswerSource[]): SearchAnswer | null {
  const terms = queryTerms(q);
  if (!terms.length || !sources.length) return null;
  const need = Math.min(2, terms.length);
  const picked: { source: AnswerSource; quote: string; hits: number }[] = [];
  const seenThreads = new Set<string>();
  for (const source of sources) {
    if (seenThreads.has(source.gmailThreadId)) continue;
    let best: { quote: string; hits: number } | null = null;
    for (const sentence of sentences(source.text)) {
      const lower = sentence.toLowerCase();
      const hits = terms.filter((t) => lower.includes(t)).length;
      if (hits >= need && (!best || hits > best.hits)) best = { quote: sentence, hits };
    }
    if (best) {
      picked.push({ source, quote: best.quote, hits: best.hits });
      seenThreads.add(source.gmailThreadId);
    }
    if (picked.length >= 3) break;
  }
  if (!picked.length) return null;
  if (!looksLikeQuestion(q) && picked[0]!.hits < terms.length) return null;
  return {
    text: picked.map((p) => p.quote).join(" "),
    citations: picked.map((p) => ({
      conversationId: p.source.conversationId,
      gmailThreadId: p.source.gmailThreadId,
      subject: p.source.subject,
      fromName: p.source.fromName,
      fromAddr: p.source.fromAddr,
      sentAt: p.source.sentAt,
      quote: p.quote,
    })),
  };
}
