import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  LATENCY_EDGES_MS,
  nerdDayKey,
  readNerdCounters,
  type LatencyAgg,
  type NerdCounters,
} from "./nerdCounters.js";
import { readStoragePruneReport } from "./storagePrune.js";

/**
 * Advanced stats for Stats for nerds: response time + inbox, storage,
 * search + clicks, AI usage, and sending. Everything is computed locally
 * from mail.sqlite, the search index, files under userData, and the
 * local-only nerd counters (see nerdCounters.ts). Nothing here leaves the
 * Mac; the renderer only receives aggregates.
 *
 * Historical where a source exists (message timestamps, ai_summaries,
 * search_clicks, attachment_hashes, action_queue), counted going forward
 * where none does (undo rate, draft acceptance, dictation, queries,
 * inbox-zero days) — `countersSince` is the honest start of the latter.
 */

import type {
  AdvancedStats,
  AiStats,
  DbDetail,
  LatencyView,
  ResponseStats,
  SearchStats,
  SendingStats,
  StatPoint,
  StorageStats,
} from "./advancedStatsTypes.js";

export type {
  AdvancedStats,
  AiStats,
  DbDetail,
  LatencyView,
  ResponseStats,
  SearchStats,
  SendingStats,
  StatPoint,
  StatRow,
  StorageStats,
} from "./advancedStatsTypes.js";

const DAY_MS = 86_400_000;
/** Replies slower than this are a new conversation, not a response time. */
const MAX_REPLY_MS = 30 * DAY_MS;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

function emailOf(raw: string): string {
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(raw)?.[1];
  return (angled ?? raw).trim().toLowerCase();
}

/** Last `count` local days ending today, oldest first, zero-filled. */
function daySeries(now: number, count: number, valueFor: (day: string) => number): StatPoint[] {
  const out: StatPoint[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const at = new Date(now - i * DAY_MS);
    const day = nerdDayKey(at.getTime());
    out.push({ label: `${at.getMonth() + 1}/${at.getDate()}`, value: valueFor(day) });
  }
  return out;
}

function counterSeries(counters: NerdCounters, event: keyof NerdCounters["totals"], now: number): StatPoint[] {
  return daySeries(now, 14, (day) => counters.days[day]?.[event] ?? 0);
}

type MsgRow = {
  conversationID: string;
  sender: string;
  sentAtMs: number;
  fromSelf: boolean;
  isDraft: boolean;
  reaction: boolean;
  unread: boolean;
  scheduledAt: string | null;
  mailbox: string;
  inboxTab: string | null;
};

function openReadOnly(file: string): DatabaseSync | null {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) return null;
    return new DatabaseSync(file, { readOnly: true });
  } catch {
    return null;
  }
}

function tableExists(db: DatabaseSync, table: string): boolean {
  try {
    const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(table) as
      | { ok: number }
      | undefined;
    return Boolean(row);
  } catch {
    return false;
  }
}

function scalar(db: DatabaseSync, sql: string): number {
  try {
    const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
    const value = row ? Object.values(row)[0] : 0;
    return typeof value === "bigint" ? Number(value) : typeof value === "number" ? value : 0;
  } catch {
    return 0;
  }
}

function dbDetail(db: DatabaseSync, file: string, tables: string[]): DbDetail {
  const pageSize = scalar(db, "PRAGMA page_size");
  const pageCount = scalar(db, "PRAGMA page_count");
  const freelistPages = scalar(db, "PRAGMA freelist_count");
  // dbstat gives per-table bytes when compiled in; row counts always work.
  const bytesByTable = new Map<string, number>();
  try {
    const rows = db.prepare("SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name").all() as {
      name: string;
      bytes: number | bigint;
    }[];
    for (const row of rows) bytesByTable.set(row.name, Number(row.bytes));
  } catch {
    /* dbstat not compiled in */
  }
  return {
    bytes: fileSize(file),
    walBytes: fileSize(`${file}-wal`),
    pageSize,
    pageCount,
    freelistPages,
    freelistPct: pageCount > 0 ? Math.round((freelistPages / pageCount) * 1000) / 10 : null,
    tables: tables
      .filter((table) => tableExists(db, table))
      .map((table) => ({
        label: table,
        rows: scalar(db, `SELECT COUNT(*) FROM "${table}"`),
        bytes: bytesByTable.get(table) ?? null,
      }))
      .sort((a, b) => (b.bytes ?? b.rows) - (a.bytes ?? a.rows)),
  };
}

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** Recursive size + file count. Symlinks are not followed. */
function dirSize(dir: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const walk = (current: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        bytes += fileSize(full);
        files += 1;
      }
    }
  };
  walk(dir);
  return { bytes, files };
}

const REPLY_BUCKETS: { label: string; maxMs: number }[] = [
  { label: "<5m", maxMs: 5 * 60_000 },
  { label: "5–30m", maxMs: 30 * 60_000 },
  { label: "30m–1h", maxMs: 3_600_000 },
  { label: "1–4h", maxMs: 4 * 3_600_000 },
  { label: "4–24h", maxMs: DAY_MS },
  { label: "1–3d", maxMs: 3 * DAY_MS },
  { label: "3–7d", maxMs: 7 * DAY_MS },
  { label: "7–30d", maxMs: MAX_REPLY_MS + 1 },
];

function replyHistogram(values: number[]): StatPoint[] {
  return REPLY_BUCKETS.map((bucket, index) => {
    const floor = index === 0 ? 0 : REPLY_BUCKETS[index - 1]!.maxMs;
    return { label: bucket.label, value: values.filter((v) => v >= floor && v < bucket.maxMs).length };
  });
}

function latencyView(agg: LatencyAgg | undefined): LatencyView | null {
  if (!agg || agg.count === 0) return null;
  const labels = ["<1s", "1–3s", "3–5s", "5–6s", "6–8s", "8–15s", "15–30s", "30–60s", ">60s"];
  // Median from the histogram: first bucket crossing half, at its midpoint.
  let seen = 0;
  let medianMs: number | null = null;
  for (let i = 0; i < agg.buckets.length; i += 1) {
    seen += agg.buckets[i] ?? 0;
    if (seen >= agg.count / 2) {
      const low = i === 0 ? 0 : LATENCY_EDGES_MS[i - 1]!;
      const high = LATENCY_EDGES_MS[i] ?? low * 2;
      medianMs = (low + high) / 2;
      break;
    }
  }
  return {
    count: agg.count,
    avgMs: agg.sumMs / agg.count,
    medianMs,
    maxMs: agg.maxMs,
    histogram: labels.map((label, i) => ({ label, value: agg.buckets[i] ?? 0 })),
  };
}

function zeroStreaks(counters: NerdCounters, now: number): ResponseStats["zero"] {
  const days = Object.keys(counters.inboxDays).sort();
  const isZero = (day: string) => (counters.inboxDays[day]?.inbox ?? 1) === 0;
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of days) {
    const consecutive =
      previous !== null && Date.parse(`${day}T12:00:00`) - Date.parse(`${previous}T12:00:00`) === DAY_MS;
    run = isZero(day) ? (consecutive ? run + 1 : 1) : 0;
    longest = Math.max(longest, run);
    previous = day;
  }
  // Current streak ends today, or yesterday if today has no snapshot yet.
  let current = 0;
  for (let i = 0; i < 400; i += 1) {
    const day = nerdDayKey(now - i * DAY_MS);
    if (!(day in counters.inboxDays)) {
      if (i === 0) continue;
      break;
    }
    if (!isZero(day)) break;
    current += 1;
  }
  return {
    currentStreak: current,
    longestStreak: longest,
    zeroDays: days.filter(isZero).length,
    recordedDays: days.length,
    series: days.slice(-30).map((day) => ({
      label: day.slice(5).replace("-", "/"),
      value: counters.inboxDays[day]?.inbox ?? 0,
    })),
  };
}

export function computeAdvancedStats(input: {
  userDataDir: string;
  accountEmail: string;
  now?: number;
}): AdvancedStats {
  const now = input.now ?? Date.now();
  const dir = input.userDataDir;
  const counters = readNerdCounters(dir, now);
  const mailFile = path.join(dir, "mail.sqlite");
  const mail = openReadOnly(mailFile);

  // ---- mail-derived: response, inbox, sending history, AI summaries ----
  let messages: MsgRow[] = [];
  let self = new Set<string>();
  let inboxThreads = 0;
  let unreadThreads = 0;
  const mailboxCounts = new Map<string, number>();
  let summaries: AiStats = {
    summaries: 0,
    threadSummaries: 0,
    messageSummaries: 0,
    byModel: [],
    summariesPerDay: daySeries(now, 14, () => 0),
    firstSummaryAt: null,
    lastSummaryAt: null,
    avgSummaryChars: null,
    summariesGenerated: counters.totals.ai_summary_generated ?? 0,
    draftsGenerated: counters.totals.ai_draft_generated ?? 0,
    draftsInserted: counters.totals.ai_draft_inserted ?? 0,
    draftAcceptPct: pct(counters.totals.ai_draft_inserted ?? 0, counters.totals.ai_draft_generated ?? 0),
    dictationSessions: counters.totals.dictation_session ?? 0,
    dictationMs: counters.totals.dictation_ms ?? 0,
    dictationWords: counters.totals.dictation_words ?? 0,
    dictationWpm:
      (counters.totals.dictation_ms ?? 0) > 0
        ? Math.round(((counters.totals.dictation_words ?? 0) / ((counters.totals.dictation_ms ?? 1) / 60_000)) * 10) / 10
        : null,
  };
  let attachments = { hashed: 0, bytes: 0, distinctBytes: 0, dedupeSavedBytes: 0 };
  let calendarInvites = 0;
  const queueBuckets: StatPoint[] = [];
  let queuedNow = 0;
  let failedNow = 0;

  if (mail) {
    try {
      const accountRow = mail.prepare("SELECT value FROM meta WHERE key = 'account'").get() as
        | { value: string }
        | undefined;
      const account = accountRow ? (JSON.parse(accountRow.value) as { email?: string; selfEmails?: string[] }) : null;
      // Primary address only: send-as aliases can be shared inboxes whose
      // inbound mail is not "sent by me". Alias sends carry fromSelf.
      self = new Set(
        [account?.email ?? input.accountEmail].map((email) => email.trim().toLowerCase()).filter(Boolean),
      );
    } catch {
      self = new Set([input.accountEmail.trim().toLowerCase()].filter(Boolean));
    }
    try {
      const rows = mail
        .prepare(
          `SELECT m.conversation_id AS cid,
                  json_extract(m.json, '$.from') AS sender,
                  json_extract(m.json, '$.sentAt') AS sentAt,
                  json_extract(m.json, '$.fromSelf') AS fromSelf,
                  json_extract(m.json, '$.isDraft') AS isDraft,
                  json_extract(m.json, '$.reaction.emoji') AS emoji,
                  json_extract(m.json, '$.unread') AS unread,
                  json_extract(m.json, '$.scheduledAt') AS scheduledAt,
                  json_extract(c.json, '$.mailbox') AS mailbox,
                  json_extract(c.json, '$.inboxTab') AS inboxTab
           FROM messages m JOIN conversations c ON c.id = m.conversation_id`,
        )
        .all() as Record<string, unknown>[];
      messages = rows.flatMap((row) => {
        const sentAtMs = typeof row.sentAt === "string" ? Date.parse(row.sentAt) : NaN;
        if (!Number.isFinite(sentAtMs)) return [];
        return [
          {
            conversationID: String(row.cid ?? ""),
            sender: typeof row.sender === "string" ? row.sender : "",
            sentAtMs,
            fromSelf: row.fromSelf === 1 || row.fromSelf === true,
            isDraft: row.isDraft === 1 || row.isDraft === true,
            reaction: typeof row.emoji === "string" && row.emoji.length > 0,
            unread: row.unread === 1 || row.unread === true,
            scheduledAt: typeof row.scheduledAt === "string" ? row.scheduledAt : null,
            mailbox: typeof row.mailbox === "string" ? row.mailbox : "",
            inboxTab: typeof row.inboxTab === "string" ? row.inboxTab : null,
          },
        ];
      });
    } catch {
      messages = [];
    }
    try {
      const rows = mail
        .prepare(
          `SELECT json_extract(json, '$.mailbox') AS mailbox,
                  json_extract(json, '$.inboxTab') AS tab,
                  json_extract(json, '$.unread') AS unread
           FROM conversations`,
        )
        .all() as Record<string, unknown>[];
      for (const row of rows) {
        const mailbox = typeof row.mailbox === "string" ? row.mailbox : "unknown";
        const label = mailbox === "inbox" && typeof row.tab === "string" && row.tab !== "primary" ? row.tab : mailbox;
        mailboxCounts.set(label, (mailboxCounts.get(label) ?? 0) + 1);
        if (mailbox === "inbox" && (row.tab == null || row.tab === "primary")) {
          inboxThreads += 1;
          if (row.unread === 1 || row.unread === true) unreadThreads += 1;
        }
      }
    } catch {
      /* counts stay zero */
    }
    if (tableExists(mail, "ai_summaries")) {
      const total = scalar(mail, "SELECT COUNT(*) FROM ai_summaries");
      const thread = scalar(mail, "SELECT COUNT(*) FROM ai_summaries WHERE message_id = ''");
      const byModelRows = mail
        .prepare("SELECT model, COUNT(*) AS n FROM ai_summaries GROUP BY model ORDER BY n DESC")
        .all() as { model: string; n: number }[];
      const generated = mail.prepare("SELECT generated_at FROM ai_summaries").all() as { generated_at: number }[];
      const perDay = new Map<string, number>();
      for (const row of generated) {
        const day = nerdDayKey(row.generated_at);
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
      }
      summaries = {
        ...summaries,
        summaries: total,
        threadSummaries: thread,
        messageSummaries: total - thread,
        byModel: byModelRows.map((row) => ({ label: row.model, value: Number(row.n) })),
        summariesPerDay: daySeries(now, 14, (day) => perDay.get(day) ?? 0),
        firstSummaryAt: generated.length ? Math.min(...generated.map((r) => r.generated_at)) : null,
        lastSummaryAt: generated.length ? Math.max(...generated.map((r) => r.generated_at)) : null,
        avgSummaryChars: total > 0 ? Math.round(scalar(mail, "SELECT AVG(LENGTH(summary)) FROM ai_summaries")) : null,
      };
    }
    if (tableExists(mail, "attachment_hashes")) {
      const hashed = scalar(mail, "SELECT COUNT(*) FROM attachment_hashes");
      const bytes = scalar(mail, "SELECT COALESCE(SUM(byte_count),0) FROM attachment_hashes");
      const distinctBytes = scalar(
        mail,
        "SELECT COALESCE(SUM(max_bytes),0) FROM (SELECT MAX(byte_count) AS max_bytes FROM attachment_hashes GROUP BY sha256)",
      );
      attachments = { hashed, bytes, distinctBytes, dedupeSavedBytes: Math.max(0, bytes - distinctBytes) };
    }
    calendarInvites = tableExists(mail, "calendar_invites") ? scalar(mail, "SELECT COUNT(*) FROM calendar_invites") : 0;
    if (tableExists(mail, "action_queue")) {
      const rows = mail.prepare("SELECT bucket, json FROM action_queue").all() as { bucket: string; json: string }[];
      const byBucket = new Map<string, number>();
      for (const row of rows) {
        byBucket.set(row.bucket, (byBucket.get(row.bucket) ?? 0) + 1);
        if (row.bucket === "send") {
          try {
            const state = (JSON.parse(row.json) as { state?: string }).state;
            if (state === "failed") failedNow += 1;
            else queuedNow += 1;
          } catch {
            queuedNow += 1;
          }
        }
      }
      for (const [label, value] of [...byBucket.entries()].sort((a, b) => b[1] - a[1])) {
        queueBuckets.push({ label, value });
      }
    }
  }

  // Response pairing: inside a thread, an inbound message answered by my
  // next message (and the reverse for theirs). Drafts/reactions/spam/trash
  // never count; a gap over 30 days is a new conversation, not a reply.
  const usable = messages.filter(
    (m) => !m.isDraft && !m.reaction && m.mailbox !== "spam" && m.mailbox !== "trash" && m.mailbox !== "drafts",
  );
  const isSelf = (m: MsgRow) => m.fromSelf || self.has(emailOf(m.sender));
  const byThread = new Map<string, MsgRow[]>();
  for (const message of usable) {
    const list = byThread.get(message.conversationID) ?? [];
    list.push(message);
    byThread.set(message.conversationID, list);
  }
  const myReplies: { ms: number; at: number; email: string }[] = [];
  const theirReplies: number[] = [];
  for (const list of byThread.values()) {
    list.sort((a, b) => a.sentAtMs - b.sentAtMs);
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1]!;
      const current = list[i]!;
      const delta = current.sentAtMs - prev.sentAtMs;
      if (delta < 0 || delta > MAX_REPLY_MS) continue;
      if (!isSelf(prev) && isSelf(current)) {
        myReplies.push({ ms: delta, at: current.sentAtMs, email: emailOf(prev.sender) });
      } else if (isSelf(prev) && !isSelf(current)) {
        theirReplies.push(delta);
      }
    }
  }
  const myMs = myReplies.map((r) => r.ms);
  const byPersonMap = new Map<string, number[]>();
  for (const reply of myReplies) {
    if (!reply.email.includes("@")) continue;
    const list = byPersonMap.get(reply.email) ?? [];
    list.push(reply.ms);
    byPersonMap.set(reply.email, list);
  }
  const monthly = new Map<string, number[]>();
  for (const reply of myReplies) {
    const date = new Date(reply.at);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const list = monthly.get(key) ?? [];
    list.push(reply.ms);
    monthly.set(key, list);
  }
  const unreadMessages = usable.filter((m) => m.unread && !isSelf(m));
  const unreadAges = unreadMessages.map((m) => Math.max(0, now - m.sentAtMs));
  const response: ResponseStats = {
    replies: myReplies.length,
    medianMs: median(myMs),
    p90Ms: percentile(myMs, 0.9),
    meanMs: myMs.length ? myMs.reduce((a, b) => a + b, 0) / myMs.length : null,
    underHourPct: pct(myMs.filter((v) => v < 3_600_000).length, myMs.length),
    underDayPct: pct(myMs.filter((v) => v < DAY_MS).length, myMs.length),
    fastestMs: myMs.length ? Math.min(...myMs) : null,
    slowestMs: myMs.length ? Math.max(...myMs) : null,
    histogram: replyHistogram(myMs),
    monthlyMedian: [...monthly.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([label, values]) => ({ label, value: Math.round((median(values) ?? 0) / 60_000) })),
    byPerson: [...byPersonMap.entries()]
      .filter(([, values]) => values.length >= 3)
      .map(([email, values]) => ({ email, replies: values.length, medianMs: median(values) ?? 0 }))
      .sort((a, b) => a.medianMs - b.medianMs)
      .slice(0, 8),
    theirReplies: theirReplies.length,
    theirMedianMs: median(theirReplies),
    inboxThreads,
    unreadThreads,
    unreadMessages: unreadMessages.length,
    oldestUnreadAt: unreadMessages.length ? Math.min(...unreadMessages.map((m) => m.sentAtMs)) : null,
    medianUnreadAgeMs: median(unreadAges),
    unreadAge: replyHistogram(unreadAges),
    mailboxCounts: [...mailboxCounts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value),
    zero: zeroStreaks(counters, now),
  };

  // ---- search index + clicks ----
  // Same file naming as search-worker/db/open.ts indexFileName().
  const indexName = `index-${createHash("sha256").update(input.accountEmail.trim().toLowerCase()).digest("hex").slice(0, 16)}.sqlite`;
  const searchFile = path.join(dir, "search", indexName);
  const searchDb = openReadOnly(searchFile);
  let searchIndex: StorageStats["search"] = null;
  let search: SearchStats = {
    clicks: 0,
    distinctQueries: 0,
    distinctSenders: 0,
    firstClickAt: null,
    lastClickAt: null,
    avgRank: null,
    topRankPct: null,
    clicksPerDay: daySeries(now, 14, () => 0),
    rankHistogram: ["#1", "#2", "#3", "#4–6", "#7–11", "#12+"].map((label) => ({ label, value: 0 })),
    topSenders: [],
    queries: counters.totals.search_query ?? 0,
    queriesPerDay: counterSeries(counters, "search_query", now),
    answerClicks: counters.totals.search_answer_click ?? 0,
    clickThroughPct: null,
  };
  if (searchDb) {
    const chunks = tableExists(searchDb, "chunks") ? scalar(searchDb, "SELECT COUNT(*) FROM chunks") : 0;
    // chunk_vectors holds one row per (model, chunk), so total rows can exceed
    // the chunk count when both models have run; embedded % counts distinct
    // chunks with at least one vector. A pre-v3 index not yet migrated by the
    // indexer still carries the legacy chunks.vector column.
    const hasChunkVectors = tableExists(searchDb, "chunk_vectors");
    const vectors = hasChunkVectors
      ? scalar(searchDb, "SELECT COUNT(*) FROM chunk_vectors")
      : tableExists(searchDb, "chunks")
        ? scalar(searchDb, "SELECT COUNT(*) FROM chunks WHERE vector IS NOT NULL")
        : 0;
    const embeddedChunks = hasChunkVectors
      ? scalar(searchDb, "SELECT COUNT(DISTINCT chunk_id) FROM chunk_vectors")
      : vectors;
    searchIndex = {
      docs: tableExists(searchDb, "docs") ? scalar(searchDb, "SELECT COUNT(*) FROM docs") : 0,
      chunks,
      vectors,
      embeddedPct: pct(embeddedChunks, chunks),
      indexedMessages: tableExists(searchDb, "indexed_messages")
        ? scalar(searchDb, "SELECT COUNT(*) FROM indexed_messages")
        : 0,
      attachmentsIndexed: tableExists(searchDb, "attachments_indexed")
        ? scalar(searchDb, "SELECT COUNT(*) FROM attachments_indexed")
        : 0,
    };
    if (tableExists(searchDb, "search_clicks")) {
      const clicks = searchDb
        .prepare("SELECT query_norm, from_addr, rank, clicked_at FROM search_clicks")
        .all() as { query_norm: string; from_addr: string; rank: number; clicked_at: number }[];
      const perDay = new Map<string, number>();
      const senders = new Map<string, number>();
      const ranks = [0, 0, 0, 0, 0, 0];
      for (const click of clicks) {
        const day = nerdDayKey(click.clicked_at);
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
        if (click.from_addr) senders.set(click.from_addr, (senders.get(click.from_addr) ?? 0) + 1);
        const rank = Math.max(0, Math.floor(click.rank));
        ranks[rank === 0 ? 0 : rank === 1 ? 1 : rank === 2 ? 2 : rank <= 5 ? 3 : rank <= 10 ? 4 : 5]! += 1;
      }
      const clicksSinceCounters = clicks.filter((c) => c.clicked_at >= counters.since).length;
      search = {
        ...search,
        clicks: clicks.length,
        distinctQueries: new Set(clicks.map((c) => c.query_norm)).size,
        distinctSenders: senders.size,
        firstClickAt: clicks.length ? Math.min(...clicks.map((c) => c.clicked_at)) : null,
        lastClickAt: clicks.length ? Math.max(...clicks.map((c) => c.clicked_at)) : null,
        avgRank: clicks.length
          ? Math.round((clicks.reduce((sum, c) => sum + Math.max(0, c.rank), 0) / clicks.length) * 10) / 10
          : null,
        topRankPct: pct(ranks[0]!, clicks.length),
        clicksPerDay: daySeries(now, 14, (day) => perDay.get(day) ?? 0),
        rankHistogram: search.rankHistogram.map((point, i) => ({ ...point, value: ranks[i]! })),
        topSenders: [...senders.entries()]
          .map(([label, value]) => ({ label, value }))
          .sort((a, b) => b.value - a.value)
          .slice(0, 8),
        clickThroughPct: pct(clicksSinceCounters, search.queries),
      };
    }
  }

  // ---- storage ----
  const partDefs: { label: string; paths: string[] }[] = [
    { label: "Mail database", paths: [mailFile, `${mailFile}-wal`, `${mailFile}-shm`] },
    { label: "Search index", paths: [path.join(dir, "search")] },
    { label: "Models", paths: [path.join(dir, "models")] },
    { label: "Spaces database", paths: [path.join(dir, "spaces.sqlite"), path.join(dir, "spaces.sqlite-wal")] },
    { label: "Device sync", paths: [path.join(dir, "device-sync.sqlite"), path.join(dir, "device-sync.sqlite-wal")] },
    { label: "Inline image blobs", paths: [path.join(dir, "blobs")] },
    { label: "Avatars", paths: [path.join(dir, "avatars")] },
    { label: "Image cache", paths: [path.join(dir, "cache")] },
    { label: "Space icons", paths: [path.join(dir, "space-icons")] },
    { label: "Logs", paths: [path.join(dir, "logs")] },
  ];
  const claimed = new Set<string>();
  const parts = partDefs.map((def) => {
    let bytes = 0;
    let files = 0;
    for (const target of def.paths) {
      claimed.add(path.resolve(target));
      try {
        const stat = fs.statSync(target);
        if (stat.isDirectory()) {
          const size = dirSize(target);
          bytes += size.bytes;
          files += size.files;
        } else {
          bytes += stat.size;
          files += 1;
        }
      } catch {
        /* absent part */
      }
    }
    return { label: def.label, bytes, files };
  });
  let otherBytes = 0;
  let otherFiles = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (claimed.has(path.resolve(full))) continue;
      if (entry.isDirectory()) {
        const size = dirSize(full);
        otherBytes += size.bytes;
        otherFiles += size.files;
      } else if (entry.isFile()) {
        otherBytes += fileSize(full);
        otherFiles += 1;
      }
    }
  } catch {
    /* userData unreadable */
  }
  if (otherBytes > 0) parts.push({ label: "Everything else", bytes: otherBytes, files: otherFiles });
  parts.sort((a, b) => b.bytes - a.bytes);
  const models: { label: string; bytes: number }[] = [];
  try {
    for (const entry of fs.readdirSync(path.join(dir, "models"), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      models.push({ label: entry.name, bytes: dirSize(path.join(dir, "models", entry.name)).bytes });
    }
  } catch {
    /* no models downloaded */
  }
  models.sort((a, b) => b.bytes - a.bytes);

  const storage: StorageStats = {
    totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
    parts,
    mailDb: mail
      ? dbDetail(mail, mailFile, [
          "messages",
          "conversations",
          "people",
          "ai_summaries",
          "calendar_invites",
          "invite_scan",
          "attachment_hashes",
          "action_queue",
          "meta",
        ])
      : null,
    searchDb: searchDb
      ? dbDetail(searchDb, searchFile, ["docs", "chunks", "indexed_messages", "attachments_indexed", "search_clicks"])
      : null,
    search: searchIndex,
    attachments,
    calendarInvites,
    models,
    prune: readStoragePruneReport(dir),
  };

  // ---- sending ----
  const sent = usable.filter((m) => isSelf(m));
  const sentPerDayMap = new Map<string, number>();
  for (const message of sent) {
    const day = nerdDayKey(message.sentAtMs);
    sentPerDayMap.set(day, (sentPerDayMap.get(day) ?? 0) + 1);
  }
  const sending: SendingStats = {
    sentTotal: sent.length,
    sentPerDay: daySeries(now, 14, (day) => sentPerDayMap.get(day) ?? 0),
    scheduledNow: messages.filter(
      (m) => m.scheduledAt !== null && Date.parse(m.scheduledAt) > now,
    ).length,
    queuedNow,
    failedNow,
    queueBuckets,
    enqueued: counters.totals.send_enqueued ?? 0,
    undone: counters.totals.send_undone ?? 0,
    undoPct: pct(counters.totals.send_undone ?? 0, counters.totals.send_enqueued ?? 0),
    sentCounted: counters.totals.send_sent ?? 0,
    failed: counters.totals.send_failed ?? 0,
    offlineRetries: counters.totals.send_offline ?? 0,
    scheduledCreated: counters.totals.send_scheduled ?? 0,
    bufferLatency: latencyView(counters.latency.send_buffer_ms),
    transportLatency: latencyView(counters.latency.send_transport_ms),
  };

  try {
    mail?.close();
  } catch {
    /* already closed */
  }
  try {
    searchDb?.close();
  } catch {
    /* already closed */
  }

  return {
    generatedAt: now,
    countersSince: counters.since,
    response,
    storage,
    search,
    ai: summaries,
    sending,
  };
}
