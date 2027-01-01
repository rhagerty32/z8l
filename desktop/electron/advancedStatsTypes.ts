/**
 * Pure types for advanced stats, shared with the renderer. Kept free of
 * node imports so the renderer tsconfig can include it (same pattern as
 * statsFacts.ts). Implementation: advancedStats.ts + nerdCounters.ts.
 */

export type NerdEvent =
  | "search_query"
  | "search_answer_click"
  | "send_enqueued"
  | "send_undone"
  | "send_sent"
  | "send_failed"
  | "send_offline"
  | "send_scheduled"
  | "ai_draft_generated"
  | "ai_draft_inserted"
  | "ai_summary_generated"
  | "dictation_session"
  | "dictation_ms"
  | "dictation_words";

export type StatPoint = { label: string; value: number };
export type StatRow = { label: string; value: string; detail?: string };

export type ResponseStats = {
  /** My replies to inbound mail, paired inside each thread. */
  replies: number;
  medianMs: number | null;
  p90Ms: number | null;
  meanMs: number | null;
  underHourPct: number | null;
  underDayPct: number | null;
  fastestMs: number | null;
  slowestMs: number | null;
  histogram: StatPoint[];
  /** Median reply time per month, last 12 months with data. */
  monthlyMedian: StatPoint[];
  /** Fastest-median correspondents with at least 3 replies. */
  byPerson: { email: string; replies: number; medianMs: number }[];
  /** Their replies to me. */
  theirReplies: number;
  theirMedianMs: number | null;
  inboxThreads: number;
  unreadThreads: number;
  unreadMessages: number;
  oldestUnreadAt: number | null;
  medianUnreadAgeMs: number | null;
  unreadAge: StatPoint[];
  mailboxCounts: StatPoint[];
  /** Inbox-zero, from daily snapshots counted going forward. */
  zero: {
    currentStreak: number;
    longestStreak: number;
    zeroDays: number;
    recordedDays: number;
    /** Primary-inbox count per recorded day, last 30 recorded days. */
    series: StatPoint[];
  };
};

export type StorageStats = {
  totalBytes: number;
  parts: { label: string; bytes: number; files: number }[];
  mailDb: DbDetail | null;
  searchDb: DbDetail | null;
  search: {
    docs: number;
    chunks: number;
    vectors: number;
    embeddedPct: number | null;
    indexedMessages: number;
    attachmentsIndexed: number;
  } | null;
  attachments: { hashed: number; bytes: number; distinctBytes: number; dedupeSavedBytes: number };
  /** Last auto-prune pass (issue #138), or null when it has never run. */
  prune: {
    at: number;
    thresholdBytes: number;
    beforeBytes: number;
    afterBytes: number;
    prunedBytes: number;
    threads: number;
    cutoffAt: number | null;
    exhausted: boolean;
  } | null;
  calendarInvites: number;
  models: { label: string; bytes: number }[];
};

export type DbDetail = {
  bytes: number;
  walBytes: number;
  pageSize: number;
  pageCount: number;
  freelistPages: number;
  freelistPct: number | null;
  tables: { label: string; rows: number; bytes: number | null }[];
};

export type SearchStats = {
  clicks: number;
  distinctQueries: number;
  distinctSenders: number;
  firstClickAt: number | null;
  lastClickAt: number | null;
  avgRank: number | null;
  topRankPct: number | null;
  clicksPerDay: StatPoint[];
  rankHistogram: StatPoint[];
  topSenders: StatPoint[];
  /** Counted going forward (no historical query log exists). */
  queries: number;
  queriesPerDay: StatPoint[];
  answerClicks: number;
  /** Clicks since counters began ÷ queries counted. Null until both exist. */
  clickThroughPct: number | null;
};

export type AiStats = {
  summaries: number;
  threadSummaries: number;
  messageSummaries: number;
  byModel: StatPoint[];
  summariesPerDay: StatPoint[];
  firstSummaryAt: number | null;
  lastSummaryAt: number | null;
  avgSummaryChars: number | null;
  summariesGenerated: number;
  draftsGenerated: number;
  draftsInserted: number;
  draftAcceptPct: number | null;
  dictationSessions: number;
  dictationMs: number;
  dictationWords: number;
  dictationWpm: number | null;
};

export type SendingStats = {
  sentTotal: number;
  sentPerDay: StatPoint[];
  scheduledNow: number;
  queuedNow: number;
  failedNow: number;
  queueBuckets: StatPoint[];
  enqueued: number;
  undone: number;
  undoPct: number | null;
  sentCounted: number;
  failed: number;
  offlineRetries: number;
  scheduledCreated: number;
  bufferLatency: LatencyView | null;
  transportLatency: LatencyView | null;
};

export type LatencyView = {
  count: number;
  avgMs: number;
  medianMs: number | null;
  maxMs: number;
  histogram: StatPoint[];
};

export type AdvancedStats = {
  generatedAt: number;
  countersSince: number;
  response: ResponseStats;
  storage: StorageStats;
  search: SearchStats;
  ai: AiStats;
  sending: SendingStats;
};

