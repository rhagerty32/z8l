/**
 * Indexer worker_thread inside the "z8l-search" utility process (plan §2.2). The only writer to the
 * index: chunking, attachment extraction and document embedding. Talks only to searchHost.
 */
import { parentPort, workerData } from "node:worker_threads";
import { createHash } from "node:crypto";
import type { GmailThread, GmailHistoryRecord } from "../electron/gmailApi.ts";
import type { AttachmentNeed, HostMsg, IndexStateValues, PowerMode, WorkerMsg } from "./protocol.ts";
import { openWriteDb } from "./db/open.ts";
import { IndexStore, type WriteResult } from "./index/store.ts";
import { storedThreadToDocs, threadToDocs, type LabelNames } from "./index/emailChunks.ts";
import { applyHistory } from "./index/history.ts";
import { reconcileThreads } from "./index/reconcile.ts";
import { extractAttachment } from "./extract/index.ts";
import { Embedder } from "./embed/embedder.ts";
import { DEFAULT_MODEL, type ModelSpec } from "./embed/model.ts";

export type IndexerInit = {
  dbFile: string;
  accountEmail: string;
  labels: { id: string; name: string }[];
  power?: PowerMode;
  /** Selected embedding model. Other models' stored vectors are kept; only chunks missing this model's vector embed. */
  model?: ModelSpec;
};

export type IndexerIn =
  | HostMsg
  | { type: "model-ready"; modelDir: string }
  | { type: "pause"; ms: number }
  | { type: "search-click"; q: string; conversationId: string; gmailThreadId: string; fromAddr?: string; rank: number };

export type IndexerOut =
  | { type: "ready"; state: Partial<IndexStateValues> }
  | { type: "to-main"; msg: WorkerMsg }
  | { type: "counts"; threadsIndexed: number; chunksTotal: number; chunksEmbedded: number; recentPassComplete: boolean; backfillDone: boolean; threadsGoal: number }
  | { type: "vectors-updated"; ids: number[] }
  | { type: "vectors-removed"; ids: number[] }
  | { type: "index-changed" }
  | { type: "error"; message: string };

const port = parentPort;
if (!port) throw new Error("indexerWorker must run as a worker_thread");
const init = workerData as IndexerInit;

const post = (msg: IndexerOut) => port.postMessage(msg);
const toMain = (msg: WorkerMsg) => post({ type: "to-main", msg });

const db = openWriteDb(init.dbFile, init.accountEmail);
const model = init.model ?? DEFAULT_MODEL;
const store = new IndexStore(db, init.accountEmail.trim().toLowerCase(), model.id);
let labelNames: LabelNames = new Map(init.labels.map((label) => [label.id, label.name]));
let power: PowerMode = init.power ?? "full";
let pausedUntil = 0;
let modelDir: string | null = null;
let embedder: Embedder | null = null;
let embedderIdleTimer: ReturnType<typeof setTimeout> | null = null;
let wakeEmbed: (() => void) | null = null;

function readStateValues(): Partial<IndexStateValues> {
  const keys: (keyof IndexStateValues)[] = [
    "backfill_phase",
    "backfill_page_token",
    "backfill_started_at",
    "recent_pass_complete",
    "history_id",
    "last_reconcile_at",
    "threads_goal",
  ];
  const out: Partial<IndexStateValues> = {};
  for (const key of keys) {
    const value = store.state(key);
    if (value !== null) (out as Record<string, string>)[key] = value;
  }
  return out;
}

let countsTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleCounts(): void {
  if (countsTimer) return;
  countsTimer = setTimeout(() => {
    countsTimer = null;
    const counts = store.counts();
    const goal = Number(store.state("threads_goal"));
    post({
      type: "counts",
      ...counts,
      recentPassComplete: store.state("recent_pass_complete") === "1",
      backfillDone: store.state("backfill_phase") === "done",
      threadsGoal: Number.isFinite(goal) && goal > 0 ? Math.floor(goal) : 0,
    });
  }, 80);
}

function afterWrite(result: WriteResult | null): void {
  if (!result) return;
  if (result.removedChunkIds.length) post({ type: "vectors-removed", ids: result.removedChunkIds });
  if (result.vectorChunkIds.length) post({ type: "vectors-updated", ids: result.vectorChunkIds });
  post({ type: "index-changed" });
  if (result.addedChunkIds.length) wakeEmbed?.();
  scheduleCounts();
}

// ---- message queue: one message at a time, in order ----

let queue: Promise<void> = Promise.resolve();
port.on("message", (msg: IndexerIn) => {
  if (msg.type === "pause") {
    pausedUntil = Math.max(pausedUntil, Date.now() + msg.ms);
    return;
  }
  if (msg.type === "power") {
    power = msg.mode;
    wakeEmbed?.();
    return;
  }
  queue = queue
    .then(async () => {
      // "User is typing": hold writes too, so the read connection never waits on a checkpoint.
      const wait = msg.type === "shutdown" ? 0 : pausedUntil - Date.now();
      if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait));
      await handle(msg);
    })
    .catch((error: unknown) => {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  });
});

async function handle(msg: IndexerIn): Promise<void> {
  switch (msg.type) {
    case "index-threads": {
      const needs: AttachmentNeed[] = [];
      for (const raw of msg.threads as GmailThread[]) {
        if (!raw?.id) continue;
        const docs = threadToDocs(raw, init.accountEmail, labelNames);
        afterWrite(store.upsertThread(docs));
        for (const item of docs.attachments) {
          if (!store.attachmentDocExists(item.gmailMessageId, item.partId)) needs.push(item);
        }
      }
      if (needs.length) toMain({ type: "need-attachments", items: needs });
      return;
    }
    case "index-stored": {
      const needs: AttachmentNeed[] = [];
      for (const thread of msg.threads) {
        if (!thread?.gmailThreadId) continue;
        const docs = storedThreadToDocs(thread, labelNames);
        afterWrite(store.upsertThread(docs));
        for (const item of docs.attachments) {
          if (!store.attachmentDocExists(item.gmailMessageId, item.partId)) needs.push(item);
        }
      }
      if (needs.length) toMain({ type: "need-attachments", items: needs });
      return;
    }
    case "thread-gone":
      afterWrite(store.deleteThreads(msg.gmailThreadIds));
      return;
    case "prune-threads":
      // Storage-threshold prune: docs go, indexed_messages tombstones stay.
      afterWrite(store.pruneThreads(msg.gmailThreadIds));
      return;
    case "backfill-page": {
      // Always answer, even with nothing missing: the host waits for this before the next page.
      toMain({ type: "need-threads", gmailThreadIds: store.missingThreads(msg.ids), forPage: true });
      return;
    }
    case "history": {
      const outcome = applyHistory(store, msg.records as GmailHistoryRecord[], labelNames);
      afterWrite(outcome.result);
      post({ type: "index-changed" });
      store.setState({ history_id: msg.historyId });
      if (outcome.needThreads.length) toMain({ type: "need-threads", gmailThreadIds: outcome.needThreads, urgent: true });
      return;
    }
    case "reconcile-ids": {
      const outcome = reconcileThreads(store, msg.liveThreadIds, msg.complete);
      afterWrite(outcome.result);
      if (msg.complete) store.setState({ last_reconcile_at: String(Date.now()) });
      if (outcome.missing.length) toMain({ type: "need-threads", gmailThreadIds: outcome.missing });
      return;
    }
    case "attachment-known-sha": {
      const status = store.attachmentStatus(msg.sha256);
      if (status?.status === "ok" && status.canonicalDocId !== null) {
        const copied = store.copyAttachment(msg.item.gmailMessageId, msg.item.partId, msg.item.filename, msg.item.mimeType, msg.sha256);
        if (copied) {
          afterWrite(copied);
          return;
        }
      } else if (status && status.status !== "ok") {
        return; // Seen before and had no text (empty, password, corrupt…): nothing to fetch.
      }
      toMain({ type: "need-attachments", items: [{ ...msg.item, fetchBytes: true }] });
      return;
    }
    case "index-attachment": {
      const bytes = new Uint8Array(Buffer.from(msg.dataB64url, "base64url"));
      const sha = createHash("sha256").update(bytes).digest("hex");
      const status = store.attachmentStatus(sha);
      if (status?.status === "ok" && status.canonicalDocId !== null) {
        const copied = store.copyAttachment(msg.gmailMessageId, msg.partId, msg.filename, msg.mimeType, sha);
        if (copied) {
          afterWrite(copied);
          return;
        }
      } else if (status && status.status !== "ok") {
        return;
      }
      const extracted = await extractAttachment(bytes, msg.filename, msg.mimeType);
      afterWrite(
        store.addExtractedAttachment({
          gmailMessageId: msg.gmailMessageId,
          partId: msg.partId,
          filename: msg.filename,
          mimeType: msg.mimeType,
          sha,
          byteCount: bytes.byteLength,
          status: extracted.status,
          text: extracted.text,
        }),
      );
      return;
    }
    case "attachment-failed":
      return;
    case "set-state": {
      store.setState(msg.values as Record<string, string>);
      scheduleCounts();
      toMain({ type: "state", values: readStateValues() });
      return;
    }
    case "labels":
      labelNames = new Map(msg.labels.map((label) => [label.id, label.name]));
      return;
    case "model-ready":
      modelDir = msg.modelDir;
      wakeEmbed?.();
      return;
    case "shutdown":
      try {
        db.close();
      } catch {
        // Closed.
      }
      process.exit(0);
    case "search-click":
      store.recordClick(msg);
      post({ type: "index-changed" });
      return;
    default:
      return;
  }
}

// ---- background embedding ----

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function waitForWork(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      wakeEmbed = null;
      resolve();
    }, ms);
    wakeEmbed = () => {
      clearTimeout(timer);
      wakeEmbed = null;
      resolve();
    };
  });
}

function armEmbedderIdle(): void {
  if (embedderIdleTimer) clearTimeout(embedderIdleTimer);
  embedderIdleTimer = setTimeout(() => {
    const current = embedder;
    embedder = null;
    void current?.release();
  }, 5 * 60_000);
}

async function embedLoop(): Promise<void> {
  for (;;) {
    if (!modelDir || power === "paused") {
      await waitForWork(30_000);
      continue;
    }
    const wait = pausedUntil - Date.now();
    if (wait > 0) {
      await sleep(Math.min(wait, 1_500));
      continue;
    }
    const batchSize = power === "slow" ? 8 : 32;
    const batch = store.unembedded(batchSize);
    if (batch.length === 0) {
      await waitForWork(60_000);
      continue;
    }
    try {
      embedder ??= await Embedder.load(modelDir, { threads: 2, spec: model });
    } catch (error) {
      post({ type: "error", message: `document embedder failed to load: ${error instanceof Error ? error.message : String(error)}` });
      modelDir = null;
      continue;
    }
    armEmbedderIdle();
    try {
      const vectors = await embedder.embedDocuments(batch.map((item) => item.text));
      const done = store.setVectors(batch.map((item, i) => ({ id: item.id, vector: vectors[i]! })));
      if (done.length) post({ type: "vectors-updated", ids: done });
      scheduleCounts();
    } catch (error) {
      post({ type: "error", message: `embedding failed: ${error instanceof Error ? error.message : String(error)}` });
      await sleep(5_000);
    }
    if (power === "slow") await sleep(1_000);
    else await sleep(0);
  }
}

post({ type: "ready", state: readStateValues() });
scheduleCounts();
void embedLoop();
