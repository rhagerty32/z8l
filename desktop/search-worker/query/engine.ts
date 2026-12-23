import type { DatabaseSync } from "node:sqlite";
import type { Hit, PostFilters, Stage } from "../protocol.ts";
import { allowedChunkIds, chunksByIds, exactChunks, hasDocFilters, type ChunkHit } from "./fts.ts";
import { groupThreads, type ScoredChunk } from "./group.ts";
import { parseQuery, type ParsedQuery } from "./parse.ts";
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
  emit: (stage: Stage, hits: Hit[], tookMs: number, postFilters?: PostFilters) => void;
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

  private allowed(parsed: ParsedQuery): Set<number> {
    const key = JSON.stringify([parsed.filters, parsed.excludes]);
    const cached = this.allowCache;
    if (cached && cached.key === key && cached.generation === this.generation) return cached.ids;
    const ids = allowedChunkIds(this.db, parsed, this.selfEmails);
    this.allowCache = { key, generation: this.generation, ids };
    return ids;
  }

  async run(q: string, options: RunOptions): Promise<RunTimings | null> {
    const t0 = performance.now();
    const limit = options.limit ?? 50;
    const stages = options.stages ?? ["exact", "final"];
    const stale = options.isStale ?? (() => false);
    const pause = options.yieldToLoop ?? (async () => {});
    const parsed = parseQuery(q);
    const postFilters: PostFilters | undefined =
      parsed.postFilters.pinned || parsed.postFilters.snoozed || parsed.postFilters.rendererMatch
        ? parsed.postFilters
        : undefined;
    const tParse = performance.now();
    const ftsChunks = exactChunks(this.db, parsed, this.selfEmails, FTS_LIMIT);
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
      const hits = groupThreads(exactScored, { limit, demoteAutomated: true });
      timings.total = performance.now() - t0;
      options.emit("final", hits, timings.total, postFilters);
      this.lastTimings = timings;
      return timings;
    }

    const tEmbed0 = performance.now();
    let queryVector: Int8Array;
    try {
      queryVector = await embedder.embedQuery(parsed.freeText);
    } catch {
      const hits = groupThreads(exactScored, { limit, demoteAutomated: true });
      timings.total = performance.now() - t0;
      options.emit("final", hits, timings.total, postFilters);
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
    const hits = groupThreads(scored, { limit, demoteAutomated: true });
    const tEnd = performance.now();
    timings.fuse = tEnd - tFuse0;
    timings.total = tEnd - t0;
    options.emit("final", hits, timings.total, postFilters);
    this.lastTimings = timings;
    return timings;
  }
}
