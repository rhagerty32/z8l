/**
 * Messages between the renderer, the main process and the "z8l-search" utility process.
 * Types only: `src/` imports this file with `import type`, so nothing here reaches the renderer bundle.
 * (`electron/` keeps its own structural copy of the host-side shapes because its tsconfig rootDir is
 * `electron/`.)
 */

export type Stage = "exact" | "final";

// renderer → search (over the window's MessagePort)
export type QueryMsg = { type: "query"; requestId: number; q: string; limit?: number; stages?: Stage[] };
export type CancelMsg = { type: "cancel"; requestId: number };
export type StatusMsg = { type: "status" };
/** A search result was opened. Local-only ranking feedback; never sent anywhere. */
export type ClickMsg = {
  type: "click";
  q: string;
  conversationId: string;
  gmailThreadId: string;
  fromAddr?: string;
  rank: number;
};
export type RendererToSearch = QueryMsg | CancelMsg | StatusMsg | ClickMsg;

// search → renderer
export type Hit = {
  conversationId: string;
  gmailThreadId: string;
  score: number;
  matchedBy: "exact" | "semantic" | "both";
  snippet?: string;
  sentAt: number;
  source: "email" | "attachment";
  filename?: string;
};

/** z8l-local state the index does not hold. The renderer filters these against its own cache. */
export type PostFilters = { pinned?: boolean; snoozed?: boolean; rendererMatch?: boolean };

export type AnswerCitation = {
  conversationId: string;
  gmailThreadId: string;
  subject: string;
  fromName: string;
  /** Bare lowercase sender address, for click feedback (search_clicks.from_addr). */
  fromAddr?: string;
  sentAt: number;
  quote: string;
};

/** Extractive answer composed from top hits. Absent when nothing is confident enough. */
export type SearchAnswer = { text: string; citations: AnswerCitation[] };

export type ResultsMsg = {
  type: "results";
  requestId: number;
  stage: Stage;
  hits: Hit[];
  tookMs: number;
  postFilters?: PostFilters;
  answer?: SearchAnswer;
};

export type Capabilities = {
  type: "capabilities";
  fts: boolean;
  semantic: boolean;
  recentPassComplete: boolean;
  /** Backfill has walked the whole mailbox. */
  backfillDone: boolean;
  threadsIndexed: number;
  /** Gmail's estimate of every thread. 0 until that answer arrives. */
  threadsGoal: number;
  chunksEmbedded: number;
  chunksTotal: number;
};

export type SearchToRenderer = ResultsMsg | Capabilities;

export type BackfillPhase = "recent90" | "older" | "done";

export type AttachmentNeed = {
  gmailMessageId: string;
  attachmentId: string;
  partId: string;
  filename: string;
  mimeType: string;
  size: number;
  /** Set when the worker already ruled out the read-only hash shortcut: fetch the bytes. */
  fetchBytes?: boolean;
};

/** A thread already stored in mail.sqlite. The indexer reads this instead of a raw Gmail payload. */
export type StoredSearchThread = {
  gmailThreadId: string;
  conversationId: string;
  subject: string;
  labelIds: string[];
  messages: StoredSearchMessage[];
};

export type StoredSearchMessage = {
  gmailMessageId: string;
  from: string;
  fromName: string;
  sentAt: string;
  body: string;
  quotedBody: string;
  recipients: string[];
  draft: boolean;
  scheduled: boolean;
  unread: boolean;
  automated: boolean;
  rfcMessageId: string;
  /** Set when this message is an emoji reaction pointing at another message in the thread. */
  reactionTo: string;
  attachments: { filename: string; byteCount: number; mimeType: string; attachmentId: string; partId: string }[];
};

// main → search (parentPort)
export type HostMsg =
  | {
      type: "init";
      dbDir: string;
      modelDir: string;
      accountEmail: string;
      labels: { id: string; name: string }[];
      power?: PowerMode;
      /** Labs › Larger search model. Selects the embedding model spec for this process run. */
      largerSearchModel?: boolean;
    }
  | { type: "attach-port" }
  | { type: "index-threads"; threads: unknown[] }
  | { type: "index-stored"; threads: StoredSearchThread[] }
  | { type: "index-attachment"; gmailMessageId: string; partId: string; filename: string; mimeType: string; dataB64url: string }
  | { type: "attachment-known-sha"; item: AttachmentNeed; sha256: string }
  | { type: "attachment-failed"; gmailMessageId: string; partId: string }
  | { type: "backfill-page"; ids: string[] }
  | { type: "history"; records: unknown[]; historyId: string }
  | { type: "reconcile-ids"; liveThreadIds: string[]; complete: boolean }
  | { type: "thread-gone"; gmailThreadIds: string[] }
  | { type: "prune-threads"; gmailThreadIds: string[] }
  | { type: "set-state"; values: Partial<IndexStateValues> }
  | { type: "labels"; labels: { id: string; name: string }[] }
  | { type: "power"; mode: PowerMode }
  | { type: "shutdown" };

export type PowerMode = "full" | "slow" | "paused";

export type IndexStateValues = {
  backfill_phase: BackfillPhase;
  backfill_page_token: string;
  backfill_started_at: string;
  recent_pass_complete: "0" | "1";
  history_id: string;
  last_reconcile_at: string;
  threads_goal: string;
};

// search → main
export type WorkerMsg =
  | { type: "need-threads"; gmailThreadIds: string[]; urgent?: boolean; forPage?: boolean }
  | { type: "need-attachments"; items: AttachmentNeed[] }
  | { type: "state"; values: Partial<IndexStateValues> }
  | { type: "ready" }
  | { type: "log"; message: string }
  | Capabilities;
