import type { DatabaseSync } from "node:sqlite";
import type { Hit, PostFilters, Stage } from "../protocol.ts";
import { allowedChunkIds, buildMatchOr, chunksByIds, exactChunks, hasDocFilters, type ChunkHit } from "./fts.ts";
import { decayedClickWeight, groupThreads, type RankingSignals, type ScoredChunk } from "./group.ts";
import type { SearchAnswer } from "../protocol.ts";
import { parseQuery, type ParsedQuery } from "./parse.ts";
import { correctTerm } from "./correct.ts";
import { composeAnswer, type AnswerSource } from "./answer.ts";
import { rrf } from "./rrf.ts";
import { DIMS, int8FromBlob, VectorMatrix } from "./vectors.ts";
import { MODEL_ID } from "../embed/model.ts";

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

export type RunTimings = { parse: number; exact: number; embed: number; scan: number; fuse: number; answer: number; total: number };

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
  readonly matrix: VectorMatrix;
  /** Only the active model's vectors enter the matrix; other models' rows stay on disk for a switch back. Partial coverage is fine: the scan covers what exists and FTS covers the rest. */
  readonly modelId: string;
  embedder: QueryEmbedder | null = null;
  /**
   * Loads the query embedder on first semantic query. The ONNX session is ~90 MB RSS resident
   * and releasing it returns nothing to the OS, so the only residency saving is not loading it
   * until search is actually used; the exact stage has already emitted by then, and the load
   * itself measured ~120 ms (Dec 29, 2026). Set by the host once the model is verified.
   */
  embedderProvider: (() => Promise<QueryEmbedder | null>) | null = null;
  private allowCache: { key: string; generation: number; ids: Set<number> } | null = null;
  /** Bumped when the index changes, so cached filter sets are rebuilt. */
  generation = 0;
  lastTimings: RunTimings | null = null;

  readonly db: DatabaseSync;
  selfEmails: string[];

  constructor(db: DatabaseSync, selfEmails: string[], options: { dims?: number; modelId?: string } = {}) {
    this.db = db;
    this.selfEmails = selfEmails;
    this.matrix = new VectorMatrix(options.dims ?? DIMS);
    this.modelId = options.modelId ?? MODEL_ID;
  }

  get semanticReady(): boolean {
    return (this.embedder !== null || this.embedderProvider !== null) && this.matrix.size > 0;
  }

  /** Load every stored vector for the active model (startup or after a model change). */
  loadAllVectors(): number {
    this.matrix.clear();
    const rows = this.db
      .prepare("SELECT chunk_id AS id, vector FROM chunk_vectors WHERE model_id = ?")
      .iterate(this.modelId) as Iterable<{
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
    const stmt = this.db.prepare(
      "SELECT chunk_id AS id, vector FROM chunk_vectors WHERE model_id = ? AND chunk_id IN (SELECT value FROM json_each(?))",
    );
    for (let i = 0; i < ids.length; i += 500) {
      const rows = stmt.all(this.modelId, JSON.stringify(ids.slice(i, i + 500))) as { id: number; vector: Uint8Array }[];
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
   * Person resolution as a soft boost, never a filter. A query term that is a
   * person-like sender's first or last name AND rare as content marks that
   * sender for a bounded ranking boost (NAMED_SENDER_MULTIPLIER); the term
   * stays in the query, so recall can never be destroyed by a wrong guess
   * ("parking" matching "Parking Services" hijacked whole queries when this
   * was a hard from: filter). Explicit from:Name stays a hard filter.
   * Rarity gate: the term must appear in <2% of indexed chunks, so common
   * words that coincide with names (will, bill, mark, parking) don't boost.
   */
  private peopleCache: { generation: number; byName: Map<string, string[]> } | null = null;

  /** First/last name -> sender addresses for person-like senders, built once per index generation. */
  private peopleByName(): Map<string, string[]> {
    if (this.peopleCache?.generation === this.generation) return this.peopleCache.byName;
    const byName = new Map<string, string[]>();
    try {
      const rows = this.db
        .prepare(
          `SELECT from_name, lower(from_addr) AS f, COUNT(*) AS c FROM docs
           WHERE source_type='email' AND from_addr <> '' AND from_name LIKE '% %'
           GROUP BY from_name, f HAVING c >= 2`,
        )
        .all() as { from_name: string; f: string; c: number }[];
      const org = /\b(services|support|team|notifications|inc|llc|corp|company|group|systems|solutions)\b/i;
      for (const row of rows) {
        if (org.test(row.from_name)) continue;
        const parts = row.from_name.toLowerCase().split(/[^a-z]+/).filter(Boolean);
        for (const part of [parts[0], parts[parts.length - 1]]) {
          if (!part || part.length < 3) continue;
          const list = byName.get(part) ?? [];
          if (!list.includes(row.f) && list.length < 3) list.push(row.f);
          byName.set(part, list);
        }
      }
    } catch { /* person boost is optional */ }
    this.peopleCache = { generation: this.generation, byName };
    return byName;
  }

  private namedSenders(parsed: ParsedQuery): Set<string> {
    const named = new Set<string>();
    if (parsed.terms.length < 2 || parsed.filters.from.length) return named;
    const byName = this.peopleByName();
    if (!byName.size) return named;
    try {
      const total = Number(
        (this.db.prepare("SELECT COUNT(*) AS c FROM chunks").get() as { c: number }).c,
      );
      if (!total) return named;
      for (const term of parsed.terms) {
        if (term.phrase || term.column || term.text.length < 3) continue;
        const word = term.text.toLowerCase();
        const addrs = byName.get(word);
        if (!addrs) continue;
        // Rarity gate, checked only for actual name matches: common content
        // words that coincide with names (will, bill, parking) don't boost.
        const cap = Math.floor(total * 0.02) + 1;
        const freq = Number(
          (this.db
            .prepare("SELECT COUNT(*) AS c FROM (SELECT 1 FROM chunks_fts WHERE chunks_fts MATCH ? LIMIT ?)")
            .get(`"${word}"`, cap) as { c: number }).c,
        );
        if (freq >= cap) continue;
        for (const addr of addrs) named.add(addr);
      }
    } catch { /* person boost is optional */ }
    return named;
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
        `SELECT c.clean_text AS text, d.subject, d.from_name, d.from_addr, d.sent_at
         FROM chunks c JOIN docs d ON d.id = c.doc_id
         WHERE c.thread_id = ? ORDER BY c.ordinal LIMIT 3`,
      );
      for (const hit of hits.slice(0, 5)) {
        const rows = stmt.all(hit.gmailThreadId) as { text: string; subject: string; from_name: string; from_addr: string; sent_at: number }[];
        for (const row of rows) {
          sources.push({
            conversationId: hit.conversationId,
            gmailThreadId: hit.gmailThreadId,
            subject: row.subject,
            fromName: row.from_name,
            fromAddr: row.from_addr || undefined,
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
    const named = this.namedSenders(parsed);
    const postFilters: PostFilters | undefined =
      parsed.postFilters.pinned || parsed.postFilters.snoozed || parsed.postFilters.rendererMatch
        ? parsed.postFilters
        : undefined;
    const tParse = performance.now();
    let ftsChunks = exactChunks(this.db, parsed, this.selfEmails, FTS_LIMIT);
    let ftsOrFallback = false;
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
    if (ftsChunks.length < 3) {
      // Natural-language query: AND of every word matches nothing, so fall back to
      // OR of content terms ranked by BM25. Fusion decides how much it counts.
      const orMatch = buildMatchOr(parsed.terms);
      if (orMatch) {
        const orChunks = exactChunks(this.db, parsed, this.selfEmails, FTS_LIMIT, orMatch);
        if (orChunks.length > ftsChunks.length) { ftsChunks = orChunks; ftsOrFallback = true; }
      }
    }
    const tExact = performance.now();
    const exactScored: ScoredChunk[] = ftsChunks.map((chunk) => ({ ...chunk, matchedBy: "exact" }));
    const exactHits = groupThreads(exactScored, { limit });
    if (stages.includes("exact")) options.emit("exact", exactHits, tExact - t0, postFilters);
    const timings: RunTimings = { parse: tParse - t0, exact: tExact - tParse, embed: 0, scan: 0, fuse: 0, answer: 0, total: 0 };
    if (!stages.includes("final")) {
      timings.total = performance.now() - t0;
      this.lastTimings = timings;
      return timings;
    }
    await pause();
    if (stale()) return null;

    let embedder = this.embedder;
    if (!embedder && parsed.semantic && this.matrix.size > 0 && this.embedderProvider) {
      embedder = await this.embedderProvider().catch(() => null);
      if (embedder) this.embedder = embedder;
      if (stale()) return null;
    }
    if (!parsed.semantic || !embedder || this.matrix.size === 0) {
      const hits = groupThreads(exactScored, { limit, demoteAutomated: true, signals: { ...this.signals(), namedSenders: named } });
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
      const hits = groupThreads(exactScored, { limit, demoteAutomated: true, signals: { ...this.signals(), namedSenders: named } });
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
      // OR-fallback BM25 is weak evidence next to semantic: downweight it in fusion.
      { take: RRF_TAKE, wFts: ftsOrFallback ? 0.15 : 1.0 },
    );
    const scored: ScoredChunk[] = [];
    for (const entry of fused) {
      const chunk = byId.get(entry.id);
      if (!chunk) continue;
      scored.push({ ...chunk, score: entry.score, matchedBy: entry.fts && entry.vec ? "both" : entry.vec ? "semantic" : "exact" });
    }
    const hits = groupThreads(scored, { limit, demoteAutomated: true, signals: { ...this.signals(), namedSenders: named } });
    const tEnd = performance.now();
    timings.fuse = tEnd - tFuse0;
    const answer = this.answerFor(q, hits) ?? undefined;
    timings.answer = performance.now() - tEnd;
    timings.total = performance.now() - t0;
    options.emit("final", hits, timings.total, postFilters, answer);
    this.lastTimings = timings;
    return timings;
  }
}
