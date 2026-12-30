/**
 * "z8l-search" utility process entry (plan §2.2). The query thread lives here: read-only SQLite,
 * the query embedder and the in-memory vector matrix. Renderer windows talk to it over their own
 * MessagePort, so the main process is never in the per-keystroke path. Indexing runs in a
 * worker_thread (indexerWorker) that is the only writer.
 */
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { DatabaseSync } from "node:sqlite";
import type { Capabilities, HostMsg, PowerMode, RendererToSearch, SearchToRenderer, WorkerMsg } from "./protocol.ts";
import type { IndexerIn, IndexerInit, IndexerOut } from "./indexerWorker.ts";
import { indexFileName, openReadDb } from "./db/open.ts";
import { QueryEngine } from "./query/engine.ts";
import { downloadModel, downloadRetryDelayMs, verifyModel } from "./embed/download.ts";
import { Embedder } from "./embed/embedder.ts";
import { modelForLargerSetting, type ModelSpec } from "./embed/model.ts";

type PortLike = {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  start(): void;
  close?(): void;
};

type ParentPortLike = {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown; ports: PortLike[] }) => void): unknown;
};

const parent = (process as unknown as { parentPort?: ParentPortLike }).parentPort;
if (!parent) throw new Error("searchHost must run in an Electron utility process");

const toMain = (msg: WorkerMsg) => parent.postMessage(msg);
const log = (message: string) => toMain({ type: "log", message });

let indexer: Worker | null = null;
let readDb: DatabaseSync | null = null;
let engine: QueryEngine | null = null;
let modelDir = "";
let model: ModelSpec = modelForLargerSetting(false);
let power: PowerMode = "full";
let downloadAttempt = 0;
let downloadTimer: ReturnType<typeof setTimeout> | null = null;
let downloading = false;
const ports = new Set<PortLike>();
const latest = new Map<PortLike, number>();
const pending = new Map<PortLike, { requestId: number; q: string; limit?: number; stages?: ("exact" | "final")[] }>();
let running = false;
let lastPause = 0;

const caps: Capabilities = {
  type: "capabilities",
  fts: false,
  semantic: false,
  recentPassComplete: false,
  backfillDone: false,
  threadsIndexed: 0,
  threadsGoal: 0,
  chunksEmbedded: 0,
  chunksTotal: 0,
};
let lastCapsJson = "";

function positiveGoal(value: string | undefined): number {
  const goal = Number(value);
  return Number.isFinite(goal) && goal > 0 ? Math.floor(goal) : 0;
}

function broadcastCaps(force = false): void {
  caps.semantic = Boolean(engine?.semanticReady);
  const json = JSON.stringify(caps);
  if (!force && json === lastCapsJson) return;
  lastCapsJson = json;
  for (const port of ports) port.postMessage(caps satisfies SearchToRenderer);
  toMain(caps);
}

function toIndexer(msg: IndexerIn): void {
  indexer?.postMessage(msg);
}

// ---- queries ----

function onPortMessage(port: PortLike, data: RendererToSearch): void {
  if (!data || typeof data !== "object") return;
  if (data.type === "status") {
    port.postMessage(caps);
    return;
  }
  if (data.type === "click") {
    toIndexer({
      type: "search-click",
      q: data.q,
      conversationId: data.conversationId,
      gmailThreadId: data.gmailThreadId,
      fromAddr: data.fromAddr,
      rank: data.rank,
    });
    return;
  }
  if (data.type === "cancel") {
    if ((latest.get(port) ?? 0) <= data.requestId) latest.set(port, data.requestId + 0.5);
    pending.delete(port);
    return;
  }
  if (data.type !== "query") return;
  latest.set(port, data.requestId);
  pending.set(port, { requestId: data.requestId, q: data.q, limit: data.limit, stages: data.stages });
  const now = Date.now();
  if (now - lastPause > 500) {
    lastPause = now;
    toIndexer({ type: "pause", ms: 1_500 });
  }
  if (!running) void drain();
}

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

async function drain(): Promise<void> {
  running = true;
  try {
    // Let a burst of keystrokes land first; only the newest per window runs.
    await yieldToLoop();
    while (pending.size) {
      const [port, request] = pending.entries().next().value as [PortLike, { requestId: number; q: string; limit?: number; stages?: ("exact" | "final")[] }];
      pending.delete(port);
      if (latest.get(port) !== request.requestId) continue;
      if (!engine) {
        port.postMessage({ type: "results", requestId: request.requestId, stage: "final", hits: [], tookMs: 0 } satisfies SearchToRenderer);
        continue;
      }
      try {
        await engine.run(request.q, {
          limit: request.limit,
          stages: request.stages,
          isStale: () => latest.get(port) !== request.requestId,
          yieldToLoop,
          emit: (stage, hits, tookMs, postFilters, answer) => {
            if (latest.get(port) !== request.requestId) return;
            port.postMessage({ type: "results", requestId: request.requestId, stage, hits, tookMs, postFilters, answer } satisfies SearchToRenderer);
          },
        });
      } catch (error) {
        log(`query failed: ${error instanceof Error ? error.message : String(error)}`);
        port.postMessage({ type: "results", requestId: request.requestId, stage: "final", hits: [], tookMs: 0 } satisfies SearchToRenderer);
      }
      await yieldToLoop();
    }
  } finally {
    running = false;
  }
}

// ---- model ----

let queryEmbedderLoad: Promise<Embedder | null> | null = null;

async function prepareModel(): Promise<void> {
  if (!modelDir || !engine || engine.embedder || engine.embedderProvider) return;
  const status = await verifyModel(modelDir, model);
  if (status === "ready") {
    // Vectors and the indexer start now; the query session (~90 MB RSS, and release returns
    // nothing) loads lazily on the first semantic query instead of at every launch.
    engine.loadAllVectors();
    const dir = modelDir;
    const spec = model;
    engine.embedderProvider = () => {
      queryEmbedderLoad ??= Embedder.load(dir, { threads: 1, spec }).catch((error: unknown) => {
        log(`semantic search off: model failed to load (${error instanceof Error ? error.message : String(error)})`);
        return null;
      });
      return queryEmbedderLoad;
    };
    toIndexer({ type: "model-ready", modelDir });
    broadcastCaps();
    return;
  }
  if (status === "corrupt") log("model file failed its SHA-256 check; removed it and will fetch it again");
  scheduleDownload(0);
}

function scheduleDownload(delayMs: number): void {
  if (downloadTimer || downloading || process.env.Z8L_SEARCH_NO_DOWNLOAD === "1") return;
  downloadTimer = setTimeout(() => {
    downloadTimer = null;
    void runDownload();
  }, delayMs);
  (downloadTimer as { unref?: () => void }).unref?.();
}

async function runDownload(): Promise<void> {
  // Only on AC power (plan §5.4). Battery or a hot Mac waits for the next power change.
  if (power !== "full") return;
  downloading = true;
  try {
    await downloadModel(modelDir, model);
    downloadAttempt = 0;
    downloading = false;
    await prepareModel();
  } catch (error) {
    downloading = false;
    log(`model download failed, search stays exact-only for now: ${error instanceof Error ? error.message : String(error)}`);
    scheduleDownload(downloadRetryDelayMs(downloadAttempt++));
  }
}

// ---- indexer ----

function startIndexer(init: IndexerInit): void {
  const file = new URL("./indexerWorker.js", import.meta.url);
  indexer = new Worker(file, { workerData: init });
  indexer.on("message", (msg: IndexerOut) => {
    switch (msg.type) {
      case "ready": {
        try {
          readDb = openReadDb(init.dbFile);
          engine = new QueryEngine(readDb, [init.accountEmail], { dims: model.dims, modelId: model.id });
          caps.fts = true;
          caps.recentPassComplete = msg.state.recent_pass_complete === "1";
          caps.backfillDone = msg.state.backfill_phase === "done";
          caps.threadsGoal = positiveGoal(msg.state.threads_goal);
          broadcastCaps(true);
          toMain({ type: "state", values: msg.state });
          toMain({ type: "ready" });
          void prepareModel();
        } catch (error) {
          log(`search index failed to open: ${error instanceof Error ? error.message : String(error)}`);
        }
        return;
      }
      case "to-main":
        toMain(msg.msg);
        return;
      case "counts":
        caps.threadsIndexed = msg.threadsIndexed;
        caps.chunksTotal = msg.chunksTotal;
        caps.chunksEmbedded = msg.chunksEmbedded;
        caps.recentPassComplete = msg.recentPassComplete;
        caps.backfillDone = msg.backfillDone;
        caps.threadsGoal = msg.threadsGoal;
        broadcastCaps();
        return;
      case "vectors-updated":
        engine?.loadVectors(msg.ids);
        broadcastCaps();
        return;
      case "vectors-removed":
        engine?.removeVectors(msg.ids);
        return;
      case "index-changed":
        engine?.touch();
        return;
      case "error":
        log(`indexer: ${msg.message}`);
        return;
    }
  });
  indexer.on("error", (error: unknown) => log(`indexer crashed: ${error instanceof Error ? error.message : String(error)}`));
  indexer.on("exit", (code) => {
    if (code !== 0) {
      log(`indexer exited with code ${code}`);
      process.exit(1);
    }
  });
}

parent.on("message", (event) => {
  const msg = event.data as HostMsg;
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "init": {
      if (indexer) return;
      modelDir = msg.modelDir;
      model = modelForLargerSetting(msg.largerSearchModel === true);
      power = msg.power ?? "full";
      fs.mkdirSync(msg.dbDir, { recursive: true });
      startIndexer({
        dbFile: path.join(msg.dbDir, indexFileName(msg.accountEmail)),
        accountEmail: msg.accountEmail,
        labels: msg.labels,
        power,
        model,
      });
      return;
    }
    case "attach-port": {
      const port = event.ports[0];
      if (!port) return;
      ports.add(port);
      port.on("message", (e) => onPortMessage(port, e.data as RendererToSearch));
      port.on("close", () => {
        ports.delete(port);
        latest.delete(port);
        pending.delete(port);
      });
      port.start();
      port.postMessage(caps);
      return;
    }
    case "power":
      power = msg.mode;
      toIndexer(msg);
      if (power === "full" && engine && !engine.embedder && !engine.embedderProvider) scheduleDownload(0);
      return;
    case "shutdown":
      toIndexer(msg);
      setTimeout(() => process.exit(0), 500).unref();
      return;
    default:
      toIndexer(msg);
  }
});
