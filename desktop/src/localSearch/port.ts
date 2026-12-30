/**
 * Renderer side of the local-search MessagePort (plan §6.1). Wraps `window.z8l.localSearch`:
 * request ids, result listeners, capabilities, and dropping stale replies. Never imports the worker
 * (types only), so nothing here adds weight to the renderer bundle.
 */
import { desktopAPI } from "../desktopApi.ts";
import type { Capabilities, Hit, PostFilters, ResultsMsg, SearchAnswer, SearchToRenderer, Stage } from "../../search-worker/protocol.ts";

export type { Capabilities, Hit, PostFilters, ResultsMsg, SearchAnswer, Stage };

export const OFFLINE: Capabilities = {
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

let capabilities: Capabilities = OFFLINE;
let requestSeq = 0;
let subscribed = false;
const capabilityListeners = new Set<() => void>();
const resultListeners = new Set<(message: ResultsMsg) => void>();

function api() {
  // No window under node tests (and in any non-renderer import): local search is simply offline.
  if (typeof window === "undefined") return null;
  return desktopAPI()?.localSearch ?? null;
}

function ensureSubscribed(): void {
  if (subscribed) return;
  const bridge = api();
  if (!bridge) return;
  subscribed = true;
  bridge.onMessage((message: SearchToRenderer) => {
    if (!message || typeof message !== "object") return;
    if (message.type === "capabilities") {
      capabilities = { ...OFFLINE, ...message };
      for (const listener of capabilityListeners) listener();
      return;
    }
    if (message.type === "results") {
      for (const listener of resultListeners) listener(message);
    }
  });
}

export function localCapabilities(): Capabilities {
  ensureSubscribed();
  return capabilities;
}

export function subscribeCapabilities(listener: () => void): () => void {
  ensureSubscribed();
  capabilityListeners.add(listener);
  return () => capabilityListeners.delete(listener);
}

/** Local results replace the in-memory scan only once the recent 90 days are indexed (plan §6.2). */
export function localSearchReady(caps: Capabilities = localCapabilities()): boolean {
  return caps.fts && caps.recentPassComplete && Boolean(api()?.connected());
}

export type IndexActivity = {
  threads: number;
  goal: number;
  percent: number;
};

/** A new message is a few threads. The sidebar bar is for a real backlog, not that. */
const INDEX_BAR_MIN = 100;

/**
 * Sidebar progress while a backlog is being indexed.
 * Percent is threads indexed over the threads already stored on this Mac.
 * Null when the remaining work is a small catch-up, so one new email stays quiet.
 */
export function localIndexActivity(caps: Capabilities): IndexActivity | null {
  if (!caps.fts) return null;
  const threads = Math.max(0, Math.floor(caps.threadsIndexed));
  const goal = Math.max(0, Math.floor(caps.threadsGoal));
  const threadsLeft = goal > 0 ? Math.max(0, goal - threads) : 0;
  const chunksLeft = Math.max(0, Math.floor(caps.chunksTotal) - Math.floor(caps.chunksEmbedded));
  // Once the pass is finished, only a large embedding backlog is worth a bar.
  if (caps.backfillDone) {
    if (chunksLeft <= INDEX_BAR_MIN) return null;
    const percent = caps.chunksTotal > 0 ? Math.min(99, Math.floor((caps.chunksEmbedded / caps.chunksTotal) * 100)) : 0;
    return { threads, goal, percent };
  }
  if (threadsLeft <= INDEX_BAR_MIN) return null;
  const percent = goal > 0 ? Math.min(99, Math.floor((threads / goal) * 100)) : 0;
  return { threads, goal, percent };
}

/**
 * The sidebar may play "Indexing complete" only after the pass is finished and the embedding
 * backlog is small. A catch-up to the threads stored so far is not finished: sync is still
 * saving mail, and that gap used to flash complete and then bring the percent back.
 */
export function indexPassSettled(caps: Capabilities): boolean {
  if (!caps.fts || !caps.backfillDone) return false;
  const chunksLeft = Math.max(0, Math.floor(caps.chunksTotal) - Math.floor(caps.chunksEmbedded));
  return chunksLeft <= INDEX_BAR_MIN;
}

export function onLocalResults(listener: (message: ResultsMsg) => void): () => void {
  ensureSubscribed();
  resultListeners.add(listener);
  return () => resultListeners.delete(listener);
}

/** Sends one query. Returns its request id, or null when the search process isn't there. */
export function sendLocalQuery(q: string, options: { limit?: number; stages?: Stage[] } = {}): number | null {
  ensureSubscribed();
  const bridge = api();
  if (!bridge?.connected()) return null;
  const requestId = ++requestSeq;
  const sent = bridge.query({ type: "query", requestId, q, limit: options.limit, stages: options.stages });
  return sent ? requestId : null;
}

/** One query, one stage, as a promise. Null on timeout or when local search is down. */
export function queryLocalOnce(
  q: string,
  options: { limit?: number; stage?: Stage; timeoutMs?: number } = {},
): Promise<{ hits: Hit[]; postFilters?: PostFilters } | null> {
  const stage = options.stage ?? "final";
  return new Promise((resolve) => {
    let done = false;
    let requestId: number | null = null;
    const finish = (value: { hits: Hit[]; postFilters?: PostFilters } | null) => {
      if (done) return;
      done = true;
      off();
      clearTimeout(timer);
      resolve(value);
    };
    const off = onLocalResults((message) => {
      if (message.requestId === requestId && message.stage === stage) finish({ hits: message.hits, postFilters: message.postFilters });
    });
    const timer = setTimeout(() => finish(null), options.timeoutMs ?? 1_500);
    requestId = sendLocalQuery(q, { limit: options.limit, stages: [stage] });
    if (requestId === null) finish(null);
  });
}

const requested = new Set<string>();

/** Ask main to cache up to 10 threads the renderer has never seen. Each id is asked for once per session. */
export function cacheUncachedThreads(gmailThreadIds: string[]): void {
  const bridge = api();
  if (!bridge) return;
  const fresh = gmailThreadIds.filter((id) => id && !requested.has(id)).slice(0, 10);
  if (fresh.length === 0) return;
  for (const id of fresh) requested.add(id);
  void bridge.cacheThreads(fresh).catch(() => {});
}

/**
 * Bare lowercase sender address for click feedback, matching how the index
 * stores `docs.from_addr` — the sender-click ranking signal joins on it, so
 * a display-name form ("Dakota <dakota@x.com>") would never match.
 */
export function normalizeClickFromAddr(raw: string | null | undefined): string | undefined {
  const text = (raw ?? "").trim();
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(text)?.[1];
  const addr = (angled ?? text).trim().toLowerCase();
  return addr.includes("@") ? addr : undefined;
}

/** Log an opened result for local ranking feedback. Never leaves this Mac. */
export function sendLocalClick(click: {
  q: string;
  conversationId: string;
  gmailThreadId: string;
  fromAddr?: string;
  rank: number;
}): void {
  ensureSubscribed();
  const bridge = api();
  if (!bridge?.connected()) return;
  bridge.query({ type: "click", ...click, fromAddr: normalizeClickFromAddr(click.fromAddr) });
}

/** Test hook. */
export function resetLocalSearchForTest(): void {
  capabilities = OFFLINE;
  requestSeq = 0;
  subscribed = false;
  capabilityListeners.clear();
  resultListeners.clear();
  requested.clear();
}
