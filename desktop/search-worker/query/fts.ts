import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { FtsTerm, ParsedQuery } from "./parse.ts";

/** One FTS5 string literal. Doubled quotes are FTS5's escape. */
export function ftsLiteral(text: string): string {
  return `"${text.replace(/"/g, '""')}"`;
}

function termExpr(term: FtsTerm): string {
  const body = ftsLiteral(term.text.trim()) + (term.prefix ? "*" : "");
  const scoped = term.column ? `${term.column} : ${body}` : body;
  if (!term.alternatives?.length || term.column) return scoped;
  const alts = term.alternatives.map((alt) => ftsLiteral(alt)).join(" OR ");
  return `(${scoped} OR ${alts})`;
}

/** Function words that carry no retrieval signal; ANDing them kills natural-language queries. */
export const STOPWORDS = new Set(
  "the a an and or of to in on for with from at by is are was were be been it its this that these those i you he she we they my your his her our their me him them us as into about over after before when where who whom what which how why not no do does did have has had will would can could should".split(" "),
);

/** AND of every positive term (stopwords dropped when content terms remain), or null. */
export function buildMatch(terms: FtsTerm[]): string | null {
  const usable = terms.filter((term) => /[\p{L}\p{N}]/u.test(term.text));
  const content = usable.filter(
    (term) => term.phrase || term.column || !STOPWORDS.has(term.text.toLowerCase()),
  );
  const parts = (content.length ? content : usable).map(termExpr);
  return parts.length ? parts.join(" AND ") : null;
}

/** OR of content terms: partial-match fallback when AND finds almost nothing. */
export function buildMatchOr(terms: FtsTerm[]): string | null {
  const parts = terms
    .filter((term) => !term.phrase && !term.column && term.text.length >= 3 && !STOPWORDS.has(term.text.toLowerCase()))
    .map(termExpr);
  return parts.length >= 2 ? `(${parts.join(" OR ")})` : null;
}

export type SqlPart = { sql: string; params: SQLInputValue[] };

function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Operator filters over `docs d` (plan §4.1). Spam stays out unless asked for (`in:spam` /
 * `in:anywhere`). Trash is included in plain search and when `in:trash` / `in:anywhere`.
 * `selfEmails` resolves `from:me` / `to:me`.
 */
export function filterSql(parsed: ParsedQuery, selfEmails: string[]): SqlPart {
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  const f = parsed.filters;
  const self = selfEmails.map((email) => email.toLowerCase()).filter(Boolean);
  const addressClause = (column: "from" | "to", value: string) => {
    if ((value === "me" || value === "myself") && self.length) {
      if (column === "from") {
        where.push(`(d.from_addr IN (${self.map(() => "?").join(",")}) OR d.label_ids LIKE '% SENT %')`);
        params.push(...self);
      } else {
        where.push(`(${self.map(() => "d.to_addrs LIKE ? ESCAPE '\\'").join(" OR ")})`);
        params.push(...self.map((email) => `%${likeEscape(email)}%`));
      }
      return;
    }
    const like = `%${likeEscape(value)}%`;
    if (column === "from") {
      where.push("(d.from_addr LIKE ? ESCAPE '\\' OR lower(d.from_name) LIKE ? ESCAPE '\\')");
      params.push(like, like);
    } else {
      where.push("d.to_addrs LIKE ? ESCAPE '\\'");
      params.push(like);
    }
  };
  for (const value of f.from) addressClause("from", value);
  for (const value of f.to) addressClause("to", value);
  for (const value of f.label) {
    where.push("d.label_names LIKE ? ESCAPE '\\'");
    params.push(`%${likeEscape(value)}%`);
  }
  if (f.hasAttachment) where.push("d.has_attachment = 1");
  for (const type of f.fileTypes) {
    where.push("d.file_types LIKE ?");
    params.push(`% ${type} %`);
  }
  if (f.sentAfter !== null) { where.push("d.sent_at >= ?"); params.push(f.sentAfter); }
  if (f.sentBefore !== null) { where.push("d.sent_at < ?"); params.push(f.sentBefore); }
  if (f.unread === true) where.push("d.label_ids LIKE '% UNREAD %'");
  if (f.unread === false) where.push("d.label_ids NOT LIKE '% UNREAD %'");
  if (!f.anywhere) {
    if (f.mailbox.length) {
      // "in:inbox" also finds sent mail in an inbox thread? No: Gmail's in: is per message.
      where.push(`d.mailbox IN (${f.mailbox.map(() => "?").join(",")})`);
      params.push(...f.mailbox);
    }
    if (!f.mailbox.includes("spam")) where.push("d.mailbox <> 'spam'");
  }
  for (const term of parsed.terms) {
    if (!term.identifier) continue;
    // FTS tokenizes SPOT-2592 as "spot 2592"; require the literal identifier too.
    where.push(
      "EXISTS (SELECT 1 FROM chunks y WHERE y.doc_id = d.id AND instr(lower(y.subject || ' ' || y.participants || ' ' || y.filename || ' ' || y.clean_text), ?) > 0)",
    );
    params.push(term.text.toLowerCase());
  }
  // -word is doc-level: no chunk of the message (or file) may contain it. Checked per candidate on
  // the doc's own chunks (chunks_doc index), so the cost follows the candidates, not how common the
  // excluded word is. Case-insensitive substring, a little broader than Gmail's whole-word -word.
  for (const text of parsed.excludes) {
    where.push(
      "NOT EXISTS (SELECT 1 FROM chunks y WHERE y.doc_id = d.id AND instr(lower(y.subject || ' ' || y.participants || ' ' || y.filename || ' ' || y.clean_text), ?) > 0)",
    );
    params.push(text.toLowerCase());
  }
  return { sql: where.length ? where.join(" AND ") : "1", params };
}

/** Doc-level operator filters (not excludes): a filtered vector scan builds an allow-list for these. */
export function hasDocFilters(parsed: ParsedQuery): boolean {
  const f = parsed.filters;
  return (
    f.from.length > 0 ||
    f.to.length > 0 ||
    f.label.length > 0 ||
    f.hasAttachment ||
    f.fileTypes.length > 0 ||
    f.mailbox.length > 0 ||
    f.unread !== null ||
    f.sentAfter !== null ||
    f.sentBefore !== null
  );
}

/** True when the only filter is the default trash/spam scope. Those are cheap to post-filter. */
export function onlyDefaultScope(parsed: ParsedQuery): boolean {
  const f = parsed.filters;
  return (
    f.from.length === 0 &&
    f.to.length === 0 &&
    f.label.length === 0 &&
    !f.hasAttachment &&
    f.fileTypes.length === 0 &&
    f.mailbox.length === 0 &&
    f.unread === null &&
    f.sentAfter === null &&
    f.sentBefore === null &&
    parsed.excludes.length === 0
  );
}

export type ChunkHit = {
  id: number;
  threadId: string;
  conversationId: string;
  docId: number;
  /** Higher is better. */
  score: number;
  snippet?: string;
  sentAt: number;
  source: "email" | "attachment";
  filename?: string;
  automated: boolean;
  fromAddr?: string;
  labelIds?: string;
};

type ChunkRow = {
  id: number;
  thread_id: string;
  conversation_id: string;
  doc_id: number;
  s: number;
  snip: string | null;
  sent_at: number;
  source_type: "email" | "attachment";
  filename: string | null;
  automated: number;
  from_addr: string;
  label_ids: string;
};

const SELECT_COLS =
  "c.id, c.thread_id, d.conversation_id, c.doc_id, c.sent_at, c.source_type, d.filename, d.automated, d.from_addr, d.label_ids";

function toHit(row: ChunkRow): ChunkHit {
  return {
    id: Number(row.id),
    threadId: row.thread_id,
    conversationId: row.conversation_id,
    docId: Number(row.doc_id),
    score: row.s,
    snippet: row.snip ?? undefined,
    sentAt: Number(row.sent_at),
    source: row.source_type,
    filename: row.source_type === "attachment" ? row.filename ?? undefined : undefined,
    automated: row.automated === 1,
    fromAddr: row.from_addr || undefined,
    labelIds: row.label_ids || undefined,
  };
}

/** Prepared statements are cached per SQL text; the query thread reuses a handful of shapes. */
const statementCache = new WeakMap<DatabaseSync, Map<string, ReturnType<DatabaseSync["prepare"]>>>();
export function prepared(db: DatabaseSync, sql: string): ReturnType<DatabaseSync["prepare"]> {
  let cache = statementCache.get(db);
  if (!cache) {
    cache = new Map();
    statementCache.set(db, cache);
  }
  let stmt = cache.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    if (cache.size > 64) cache.clear();
    cache.set(sql, stmt);
  }
  return stmt;
}

/**
 * Stage `exact` (plan §4.2): FTS5 bm25 over subject (4), participants (2), filename (2), body (1),
 * operator filters as SQL, capped at `limit` chunks. With no positive words (operator-only or
 * exclude-only queries) it returns the newest matching messages instead.
 *
 * Bounded work for common words: chunk ids sort by send time, so FTS5 walks matches newest first
 * in pages of EXACT_PAGE and only those rows get a bm25 score (bm25 over every match of a common
 * word was the main cost). Without operator filters the newest page is ranked; with filters, older
 * pages follow until `limit` pass or EXACT_BUDGET_MS runs out. Metadata and filters are read for
 * page rows only. Snippets aren't built: rows don't show them (no new UI on this branch).
 */
export const EXACT_PAGE = 500;
/** With operator filters, keep walking older pages until `limit` pass, within this budget. */
export const EXACT_BUDGET_MS = 10;
const EXACT_MAX_PAGES = 20;

type Ranked = { id: number; r: number };

export function exactChunks(db: DatabaseSync, parsed: ParsedQuery, selfEmails: string[], limit = 200, matchOverride?: string | null): ChunkHit[] {
  if (parsed.empty || parsed.impossible) return [];
  const filters = filterSql(parsed, selfEmails);
  const match = matchOverride === undefined ? buildMatch(parsed.terms) : matchOverride;
  if (match) {
    try {
      const fullMatch = parsed.excludes.length ? `(${match}) NOT (${parsed.excludes.map((text) => ftsLiteral(text)).join(" OR ")})` : match;
      const page = prepared(
        db,
        `SELECT rowid AS id, bm25(chunks_fts, 4.0, 2.0, 2.0, 1.0) AS r FROM chunks_fts
         WHERE chunks_fts MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ${EXACT_PAGE}`,
      );
      const started = performance.now();
      const pool: ChunkHit[] = [];
      let before = Number.MAX_SAFE_INTEGER;
      for (let pages = 1; ; pages++) {
        const rows = page.all(fullMatch, before) as Ranked[];
        if (!rows.length) break;
        before = Number(rows[rows.length - 1]!.id);
        const score = new Map(rows.map((row) => [Number(row.id), -row.r]));
        for (const hit of chunksByIds(db, [...score.keys()], parsed, selfEmails)) pool.push({ ...hit, score: score.get(hit.id)! });
        if (rows.length < EXACT_PAGE || onlyDefaultScope(parsed) || pool.length >= limit) break;
        if (pages >= EXACT_MAX_PAGES || performance.now() - started > EXACT_BUDGET_MS) break;
      }
      return pool.sort((a, b) => b.score - a.score).slice(0, limit);
    } catch {
      // A malformed FTS expression (stray syntax) means no hits, never an error in the UI.
      return [];
    }
  }
  const sql = `SELECT ${SELECT_COLS}, 0 AS s, NULL AS snip
    FROM docs d JOIN chunks c ON c.doc_id = d.id AND c.ordinal = 0
    WHERE ${filters.sql}
    ORDER BY d.sent_at DESC LIMIT ?`;
  try {
    return (prepared(db, sql).all(...filters.params, limit) as ChunkRow[]).map(toHit);
  } catch {
    return [];
  }
}

/** Metadata for chunk ids found by the vector scan, with the query's filters applied. */
export function chunksByIds(db: DatabaseSync, ids: number[], parsed: ParsedQuery, selfEmails: string[]): ChunkHit[] {
  if (ids.length === 0) return [];
  const filters = filterSql(parsed, selfEmails);
  const sql = `SELECT ${SELECT_COLS}, 0 AS s, NULL AS snip
    FROM chunks c CROSS JOIN docs d ON d.id = c.doc_id
    WHERE c.id IN (SELECT value FROM json_each(?)) AND ${filters.sql}`;
  // CROSS JOIN keeps the id list as the driving loop; otherwise a selective-looking filter such as
  // in:trash makes the planner walk every trash doc first (165 ms at 100k chunks).
  return (prepared(db, sql).all(JSON.stringify(ids), ...filters.params) as ChunkRow[]).map(toHit);
}

/** Every chunk id that passes the filters, for a filtered vector scan. */
export function allowedChunkIds(db: DatabaseSync, parsed: ParsedQuery, selfEmails: string[]): Set<number> {
  const filters = filterSql(parsed, selfEmails);
  // Docs first, then their chunk ids from the chunks_doc index (never the wide chunk rows).
  const sql = `SELECT c.id FROM docs d JOIN chunks c INDEXED BY chunks_doc ON c.doc_id = d.id WHERE ${filters.sql}`;
  const rows = prepared(db, sql).all(...filters.params) as { id: number }[];
  return new Set(rows.map((row) => Number(row.id)));
}
