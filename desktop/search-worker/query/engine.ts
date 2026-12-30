import type { DatabaseSync } from "node:sqlite";
import type { Hit, PostFilters, Stage } from "../protocol.ts";
import { allowedChunkIds, chunksByIds, exactChunks, hasDocFilters, type ChunkHit } from "./fts.ts";
import { decayedClickWeight, groupThreads, type RankingSignals, type ScoredChunk } from "./group.ts";
import type { SearchAnswer } from "../protocol.ts";
import { parseQuery, type ParsedQuery } from "./parse.ts";
import { correctTerm } from "./correct.ts";
import { composeAnswer, type AnswerSource } from "./answer.ts";
import { rrf } from "./rrf.ts";
import { int8FromBlob, VectorMatrix } from "./vectors.ts";

export type QueryEmbedder = { embedQuery(text: string): Promise<Int8Array> };

export type RunOptions = {
  limit?: number;
  stages?: Stage[];
  /** True once a newer request superseded this one. Checked between every stage. */
  isStale?: () => boolean;
  /** Let queued messages in (a newer keystroke) between stages. */
  yieldToLoop?: () => Promise<void>;
  emit: (stage: Stage, hits: Hit[], tookMs: number, postFilters?: PostFilters, answer?: SearchAnswer) => void;
};

export type RunTimings = { parse: number; exact: number; embed: number; scan: number; fuse: number; total: number };

const FTS_LIMIT = 200;
const RRF_TAKE = 50;
const SCAN_K = 200;
/** Over-fetch for the default trash/spam scope, then post-filter. */
const SCAN_K_POSTFILTER = 400;

/**
 * Runs one query against the read connection: stage `exact` (FTS5), then stage `final` (query embed,
 * int8 scan, RRF, thread grouping). Without a model, `final` is the exact hits again.
 */
export class QueryEngine {
  readonly matrix = new VectorMatrix();
  embedder: QueryEmbedder | null = null;
  private allowCache: { key: string; generation: number; ids: Set<number> } | null = null;
  /** Bumped when the index changes, so cached filter sets are rebuilt. */
  generation = 0;
  lastTimings: RunTimings | null = null;

  readonly db: DatabaseSync;
  selfEmails: string[];

  constructor(db: DatabaseSync, selfEmails: string[]) {
    this.db = db;
    this.selfEmails = selfEmails;
  }

  get semanticReady(): boolean {
    return this.embedder !== null && this.matrix.size > 0;
  }

  /** Load every stored vector (startup or after a model change). */
  loadAllVectors(): number {
    this.matrix.clear();
    const rows = this.db.prepare("SELECT id, vector FROM chunks WHERE vector IS NOT NULL").iterate() as Iterable<{
      id: number;
      vector: Uint8Array;
    }>;
    for (const row of rows) this.matrix.upsert(Number(row.id), new Int8Array(int8FromBlob(row.vector)));
    this.generation++;
    return this.matrix.size;
  }

  /** Pull vectors the indexer just wrote, by chunk id. */
  loadVectors(ids: number[]): void {
    if (ids.length === 0) return;
    const stmt = this.db.prepare("SELECT id, vector FROM chunks WHERE id IN (SELECT value FROM json_each(?)) AND vector IS NOT NULL");
    for (let i = 0; i < ids.length; i += 500) {
      const rows = stmt.all(JSON.stringify(ids.slice(i, i + 500))) as { id: number; vector: Uint8Array }[];
      for (const row of rows) this.matrix.upsert(Number(row.id), new Int8Array(int8FromBlob(row.vector)));
    }
    this.generation++;
  }

  removeVectors(ids: number[]): void {
    for (const id of ids) this.matrix.remove(id);
    this.generation++;
  }

  touch(): void {
    this.generation++;
  }

  private signalsCache: { generation: number; signals: RankingSignals } | null = null;

  /** Sender affinity + click boosts, rebuilt when the index generation changes. */
  private signals(): RankingSignals {
    const cached = this.signalsCache;
    if (cached && cached.generation === this.generation) return { ...cached.signals, now: Date.now() };
    const senderInbound = new Map<string, number>();
    try {
      const rows = this.db
        .prepare(
          "SELECT lower(from_addr) AS f, COUNT(*) AS c FROM docs WHERE source_type='email' AND from_addr <> '' GROUP BY f HAVING c > 1",
        )
        .all() as { f: string; c: number }[];
      for (const row of rows) senderInbound.set(row.f, Number(row.c));
    } catch { /* affinity is optional */ }
    const threadClicks = new Map<string, number>();
    const senderClicks = new Map<string, number>();
    try {
      const now = Date.now();
      const rows = this.db
        .prepare("SELECT gmail_thread_id, from_addr, clicked_at FROM search_clicks ORDER BY clicked_at DESC LIMIT 5000")
        .all() as { gmail_thread_id: string; from_addr: string; clicked_at: number }[];
      for (const row of rows) {
        const w = decayedClickWeight(Number(row.clicked_at), now);
        threadClicks.set(row.gmail_thread_id, (threadClicks.get(row.gmail_thread_id) ?? 0) + w);
        if (row.from_addr) {
          const f = row.from_addr.toLowerCase();
          senderClicks.set(f, (senderClicks.get(f) ?? 0) + w);
        }
      }
    } catch { /* clicks table may not exist on an older index */ }
    const signals: RankingSignals = { senderInbound, threadClicks, senderClicks };
    this.signalsCache = { generation: this.generation, signals };
    return { ...signals, now: Date.now() };
  }

  private vocabCache: { generation: number; vocab: Set<string> } | null = null;

  /** Subject/sender vocabulary for typo correction, built lazily on a near-empty result. */
  private vocab(): Set<string> {
    if (this.vocabCache?.generation === this.generation) return this.vocabCache.vocab;
    const vocab = new Set<string>();
    try {
      const rows = this.db
        .prepare("SELECT DISTINCT subject, from_name FROM docs LIMIT 20000")
        .all() as { subject: string; from_name: string }[];
      for (const row of rows) {
        for (const word of `${row.subject} ${row.from_name}`.toLowerCase().split(/[^a-z0-9]+/)) {
          if (word.length >= 4) vocab.add(word);
        }
      }
    } catch { /* correction is optional */ }
    this.vocabCache = { generation: this.generation, vocab };
    return vocab;
  }

  /**
   * Person resolution: a bare name term that matches a known sender's first or
   * last name (with other terms present) becomes a from: filter on their
   * most frequent address. `from:Name` already matches from_name in filterSql.
   */
  private resolvePeople(parsed: ParsedQuery): void {
    if (parsed.terms.length < 2 || parsed.filters.from.length) return;
    for (let i = 0; i < parsed.terms.length; i++) {
      const term = parsed.terms[i]!;
      // Only a capitalized name resolves to a person. A lowercase word is content, even when it
      // happens to match a sender's name ("parking" must not become from:"Parking Services").
      if (term.phrase || term.column || term.text.length < 3 || !/^[A-Z][a-z]+$/.test(term.text)) continue;
      try {
        const row = this.db
          .prepare(
            `SELECT from_addr, COUNT(*) AS c FROM docs
             WHERE source_type='email' AND from_addr <> ''
               AND from_name LIKE '% %'
               AND lower(from_name) NOT LIKE '%services%' AND lower(from_name) NOT LIKE '%support%'
               AND lower(from_name) NOT LIKE '%team%' AND lower(from_name) NOT LIKE '%notifications%'
               AND (lower(from_name) LIKE ? OR lower(from_name) LIKE ?)
             GROUP BY from_addr ORDER BY c DESC LIMIT 1`,
          )
          .get(`${term.text.toLowerCase()} %`, `% ${term.text.toLowerCase()}`) as
          | { from_addr: string; c: number }
          | undefined;
        if (row && Number(row.c) >= 2) {
          parsed.filters.from.push(row.from_addr.toLowerCase());
          parsed.terms.splice(i, 1);
          parsed.freeText = parsed.terms.filter((t) => !t.phrase).map((t) => t.text).join(" ");
          return;
        }
      } catch { return; }
    }
  }

  private allowed(parsed: ParsedQuery): Set<number> {
    const key = JSON.stringify([parsed.filters, parsed.excludes]);
    const cached = this.allowCache;
    if (cached && cached.key === key && cached.generation === this.generation) return cached.ids;
    const ids = allowedChunkIds(this.db, parsed, this.selfEmails);
    this.allowCache = { key, generation: this.generation, ids };
    return ids;
  }

  /** Extractive answer from the top hits' chunk text. Null when nothing is confident. */
  private answerFor(q: string, hits: Hit[]): SearchAnswer | null {
    if (!hits.length) return null;
    try {
      const sources: AnswerSource[] = [];
      const stmt = this.db.prepare(
        `SELECT c.clean_text AS text, d.subject, d.from_name, d.sent_at
         FROM chunks c JOIN docs d ON d.id = c.doc_id
         WHERE c.thread_id = ? ORDER BY c.ordinal LIMIT 3`,
      );
      for (const hit of hits.slice(0, 5)) {
        const rows = stmt.all(hit.gmailThreadId) as { text: string; subject: string; from_name: string; sent_at: number }[];
        for (const row of rows) {
          sources.push({
            conversationId: hit.conversationId,
            gmailThreadId: hit.gmailThreadId,
            subject: row.subject,
            fromName: row.from_name,
            sentAt: Number(row.sent_at),
            text: row.text,
          });
        }
      }
      return composeAnswer(q, sources);
    } catch {
      return null;
    }
  }

  async run(q: string, options: RunOptions): Promise<RunTimings | null> {
    const t0 = performance.now();
    const limit = options.limit ?? 50;
    const stages = options.stages ?? ["exact", "final"];
    const stale = options.isStale ?? (() => false);
    const pause = options.yieldToLoop ?? (async () => {});
    const parsed = parseQuery(q);
    this.resolvePeople(parsed);
    const postFilters: PostFilters | undefined =
      parsed.postFilters.pinned || parsed.postFilters.snoozed || parsed.postFilters.rendererMatch
        ? parsed.postFilters
        : undefined;
    const tParse = performance.now();
    let ftsChunks = exactChunks(this.db, parsed, this.selfEmails, FTS_LIMIT);
    if (ftsChunks.length < 3 && parsed.terms.some((t) => !t.phrase && !t.column)) {
      // Typo tolerance: correct free terms against indexed vocabulary and retry once.
      const vocab = this.vocab();
      let changed = false;
      const corrected: ParsedQuery = {
        ...parsed,
        terms: parsed.terms.map((term) => {
          if (term.phrase || term.column || term.prefix) return term;
          const fix = correctTerm(term.text, vocab);
          if (!fix) return term;
          changed = true;
          return { ...term, text: fix, alternatives: undefined };
        }),
      };
      if (changed) {
        const retry = exactChunks(this.db, corrected, this.selfEmails, FTS_LIMIT);
        if (retry.length > ftsChunks.length) ftsChunks = retry;
      }
    }
    const tExact = performance.now();
    const exactScored: ScoredChunk[] = ftsChunks.map((chunk) => ({ ...chunk, matchedBy: "exact" }));
    const exactHits = groupThreads(exactScored, { limit });
    if (stages.includes("exact")) options.emit("exact", exactHits, tExact - t0, postFilters);
    const timings: RunTimings = { parse: tParse - t0, exact: tExact - tParse, embed: 0, scan: 0, fuse: 0, total: 0 };
    if (!stages.includes("final")) {
      timings.total = performance.now() - t0;
      this.lastTimings = timings;
      return timings;
    }
    await pause();
    if (stale()) return null;

    const embedder = this.embedder;
    if (!parsed.semantic || !embedder || this.matrix.size === 0) {
      const hits = groupThreads(exactScored, { limit, demoteAutomated: true, signals: this.signals() });
      timings.total = performance.now() - t0;
      options.emit("final", hits, timings.total, postFilters, this.answerFor(q, hits) ?? undefined);
      this.lastTimings = timings;
      return timings;
    }

    const tEmbed0 = performance.now();
    let queryVector: Int8Array;
    try {
      queryVector = await embedder.embedQuery(parsed.freeText);
    } catch {
      const hits = groupThreads(exactScored, { limit, demoteAutomated: true, signals: this.signals() });
      timings.total = performance.now() - t0;
      options.emit("final", hits, timings.total, postFilters, this.answerFor(q, hits) ?? undefined);
      return timings;
    }
    const tEmbed = performance.now();
    timings.embed = tEmbed - tEmbed0;
    if (stale()) return null;

    // Doc-level operators scan inside an allow-list; default scope and -word post-filter a wider top-K.
    const defaultScope = !hasDocFilters(parsed);
    const allow = defaultScope ? null : this.allowed(parsed);
    const vecHits = this.matrix.scan(queryVector, defaultScope ? SCAN_K_POSTFILTER : SCAN_K, allow);
    const tScan = performance.now();
    timings.scan = tScan - tEmbed;
    await pause();
    if (stale()) return null;

    const tFuse0 = performance.now();
    const byId = new Map<number, ChunkHit>(ftsChunks.map((chunk) => [chunk.id, chunk]));
    const missing = vecHits.map((hit) => hit.id).filter((id) => !byId.has(id));
    // Post-filter (trash/spam scope, deleted rows) and fetch metadata for vector-only chunks.
    for (const chunk of chunksByIds(this.db, missing, parsed, this.selfEmails)) byId.set(chunk.id, chunk);
    const vecIds = vecHits.map((hit) => hit.id).filter((id) => byId.has(id));
    const fused = rrf(
      ftsChunks.map((chunk) => chunk.id),
      vecIds,
      { take: RRF_TAKE },
    );
    const scored: ScoredChunk[] = [];
    for (const entry of fused) {
      const chunk = byId.get(entry.id);
      if (!chunk) continue;
      scored.push({ ...chunk, score: entry.score, matchedBy: entry.fts && entry.vec ? "both" : entry.vec ? "semantic" : "exact" });
    }
    const hits = groupThreads(scored, { limit, demoteAutomated: true, signals: this.signals() });
    const tEnd = performance.now();
    timings.fuse = tEnd - tFuse0;
    timings.total = tEnd - t0;
    options.emit("final", hits, timings.total, postFilters, this.answerFor(q, hits) ?? undefined);
    this.lastTimings = timings;
    return timings;
  }
}
