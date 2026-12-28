import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { jsonResponse } from "./register.ts";

export const MUSE_PROMPT_MAX = 8_000;
export const MUSE_PENDING_MAX = 50;
export const MUSE_RESULT_MAX = 20_000;
export const MUSE_CONTEXT_MAX = 12_000;
export type MuseJobKind = "job" | "composer-draft" | "muse-summary";

/**
 * Cached thread context for fast (opt-in) summary/reply jobs, so Muse can
 * answer from the payload instead of reading Gmail first. Only present when
 * the user turned Muse summaries & replies on in z8l.
 */
export type MuseThreadContext = {
  subject: string;
  participants: string[];
  messages: { from: string; sentAt?: string; text: string }[];
  summary?: string;
};
export const MUSE_TEST_PROMPT =
  "This is a test from z8l, not a real email. There is no thread to open. Please reply to me that it worked.";

const WATCH_TOKEN = /^[A-Za-z0-9_-]{20,128}$/;
const THREAD_ID = /^[A-Za-z0-9_-]{1,128}$/;
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MuseInboxRow = {
  id: string;
  googleSub: string;
  email: string;
  keyHash: string;
  watchHash: string;
};

export type MuseJobRow = {
  id: string;
  seq: number;
  threadId: string;
  prompt: string;
  test: boolean;
  kind: MuseJobKind;
  context: MuseThreadContext | null;
  /** Cumulative streamed text so far; final text lands in resultText. */
  partialText: string | null;
  resultText: string | null;
  createdAt: string;
};

export type MuseStore = {
  inboxBySub(sub: string): Promise<MuseInboxRow | null>;
  inboxByKeyHash(hash: string): Promise<MuseInboxRow | null>;
  inboxByWatchHash(hash: string): Promise<MuseInboxRow | null>;
  upsertInbox(row: { googleSub: string; email: string; keyHash: string; watchHash: string }): Promise<MuseInboxRow>;
  pendingCount(inboxId: string): Promise<number>;
  latestPendingSeq(inboxId: string): Promise<number>;
  insertJob(
    inboxId: string,
    job: { threadId: string; prompt: string; test: boolean; kind: MuseJobKind; context?: MuseThreadContext | null },
  ): Promise<MuseJobRow>;
  getJob(inboxId: string, id: string): Promise<MuseJobRow | null>;
  /** Store a cumulative partial chunk. Does not ack the job. */
  setPartial(inboxId: string, id: string, partialText: string): Promise<boolean>;
  setResult(inboxId: string, id: string, text: string): Promise<boolean>;
  listPending(inboxId: string): Promise<MuseJobRow[]>;
  ack(inboxId: string, ids: string[]): Promise<number>;
};

export type MuseInboxDeps = {
  verifyIdentity(token: string): Promise<{ email: string; sub: string }>;
  store: MuseStore | null;
  publicBase: string | null;
  log?: (message: string) => void;
};

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, apikey",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

export function museJson(status: number, body: unknown): Response {
  const response = jsonResponse(status, body);
  for (const [key, value] of Object.entries(CORS)) response.headers.set(key, value);
  response.headers.set("cache-control", "no-store");
  return response;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let binary = "";
  for (const byte of buf) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function museFunctionPath(url: URL): string {
  const marker = "/muse-inbox";
  const at = url.pathname.indexOf(marker);
  if (at < 0) return url.pathname;
  return url.pathname.slice(at + marker.length) || "/";
}

function hashesEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

async function inboxForKey(store: MuseStore, request: Request): Promise<MuseInboxRow> {
  let token: string;
  try {
    token = bearer(request.headers.get("authorization"));
  } catch {
    throw new RelayError(401, "key is missing");
  }
  const hash = await sha256Hex(token);
  const inbox = await store.inboxByKeyHash(hash);
  if (!inbox || !hashesEqual(inbox.keyHash, hash)) throw new RelayError(401, "key was rejected");
  return inbox;
}

function publicUrls(base: string, watchToken: string) {
  const root = base.replace(/\/+$/, "");
  return {
    watchUrl: `${root}/watch/${watchToken}`,
    jobsUrl: `${root}/jobs`,
    ackUrl: `${root}/ack`,
  };
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = (await request.json().catch(() => null)) as unknown;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RelayError(400, "JSON body is required");
  return body as Record<string, unknown>;
}

export async function handleMuseInbox(request: Request, deps: MuseInboxDeps): Promise<Response> {
  if (request.method === "OPTIONS") return museJson(204, {});
  try {
    if (!deps.store || !deps.publicBase) throw new RelayError(500, "Muse inbox is not configured");
    const path = museFunctionPath(new URL(request.url));
    if (request.method === "POST" && (path === "/open" || path === "/open/")) {
      return await openInbox(request, deps);
    }
    if (request.method === "GET" && path.startsWith("/watch/")) {
      return await watchInbox(path.slice("/watch/".length), deps.store);
    }
    if (request.method === "POST" && (path === "/jobs" || path === "/jobs/")) {
      return await postJob(request, deps.store);
    }
    if (request.method === "GET" && (path === "/jobs" || path === "/jobs/")) {
      return await listJobs(request, deps.store);
    }
    if (request.method === "POST" && (path === "/ack" || path === "/ack/")) {
      return await ackJobs(request, deps.store);
    }
    if (request.method === "POST" && (path === "/result" || path === "/result/")) {
      return await postResult(request, deps.store);
    }
    if (request.method === "GET" && path.startsWith("/result/")) {
      return await getResult(path.slice("/result/".length), request, deps.store);
    }
    throw new RelayError(404, "not found");
  } catch (error) {
    if (error instanceof RelayError) return museJson(error.status, { error: error.message });
    deps.log?.(error instanceof Error ? error.message : "muse inbox failed");
    return museJson(500, { error: "Muse inbox failed" });
  }
}

async function openInbox(request: Request, deps: MuseInboxDeps): Promise<Response> {
  const store = deps.store!;
  let token: string;
  try {
    token = bearer(request.headers.get("authorization"));
  } catch {
    throw new RelayError(401, "Google token is missing");
  }
  const identity = await deps.verifyIdentity(token);
  const key = `muse_${randomToken(24)}`;
  const watchToken = randomToken(24);
  const inbox = await store.upsertInbox({
    googleSub: identity.sub,
    email: identity.email,
    keyHash: await sha256Hex(key),
    watchHash: await sha256Hex(watchToken),
  });
  return museJson(200, {
    inboxId: inbox.id,
    key,
    ...publicUrls(deps.publicBase!, watchToken),
  });
}

async function watchInbox(rawToken: string, store: MuseStore): Promise<Response> {
  const token = decodeURIComponent(rawToken).trim();
  if (!WATCH_TOKEN.test(token)) throw new RelayError(404, "no inbox at that URL");
  const hash = await sha256Hex(token);
  const inbox = await store.inboxByWatchHash(hash);
  if (!inbox || !hashesEqual(inbox.watchHash, hash)) throw new RelayError(404, "no inbox at that URL");
  const unread = await store.pendingCount(inbox.id);
  const cursor = unread > 0 ? await store.latestPendingSeq(inbox.id) : 0;
  return museJson(200, { unread, cursor, has_unread: unread > 0 });
}

/** Bound and shape-check client-supplied thread context; junk drops to null. */
export function sanitizeMuseContext(raw: unknown): MuseThreadContext | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const str = (input: unknown, max: number) =>
    typeof input === "string" ? input.trim().slice(0, max) : "";
  const participants = Array.isArray(value.participants)
    ? value.participants.filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, 200)).filter(Boolean).slice(0, 12)
    : [];
  const messages = Array.isArray(value.messages)
    ? value.messages
        .filter((item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === "object" && !Array.isArray(item))
        .slice(-6)
        .map((item) => ({
          from: str(item.from, 200),
          ...(str(item.sentAt, 64) ? { sentAt: str(item.sentAt, 64) } : {}),
          text: str(item.text, 1_200),
        }))
        .filter((item) => item.text)
    : [];
  const summary = str(value.summary, 600);
  const context: MuseThreadContext = {
    subject: str(value.subject, 300),
    participants,
    messages,
    ...(summary ? { summary } : {}),
  };
  if (!context.subject && messages.length === 0) return null;
  if (JSON.stringify(context).length > MUSE_CONTEXT_MAX) return null;
  return context;
}

async function postJob(request: Request, store: MuseStore): Promise<Response> {
  const inbox = await inboxForKey(store, request);
  const pending = await store.pendingCount(inbox.id);
  if (pending >= MUSE_PENDING_MAX) throw new RelayError(429, "too many jobs waiting");
  const body = await readJson(request);
  const test = body.test === true;
  const threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (test) {
    const job = await store.insertJob(inbox.id, { threadId: "", prompt: MUSE_TEST_PROMPT, test: true, kind: "job" });
    return museJson(200, { ok: true, id: job.id });
  }
  if (!THREAD_ID.test(threadId)) throw new RelayError(400, "thread id is missing");
  if (!prompt) throw new RelayError(400, "prompt is missing");
  if (prompt.length > MUSE_PROMPT_MAX) throw new RelayError(400, "prompt is too long");
  const kind: MuseJobKind =
    body.kind === "composer-draft" ? "composer-draft"
    : body.kind === "muse-summary" ? "muse-summary"
    : "job";
  // Context only rides fast jobs; a plain job stays thread-id + prompt.
  const context = kind === "job" ? null : sanitizeMuseContext(body.context);
  if (kind === "muse-summary") {
    // Precompute fires on every thread open; reuse a pending summary job
    // for the same thread instead of queueing duplicates.
    const pending = await store.listPending(inbox.id);
    const existing = pending.find(
      (job) =>
        job.kind === "muse-summary" &&
        job.threadId === threadId &&
        JSON.stringify(job.context) === JSON.stringify(context),
    );
    if (existing) return museJson(200, { ok: true, id: existing.id, deduped: true });
  }
  const job = await store.insertJob(inbox.id, { threadId, prompt, test: false, kind, context });
  return museJson(200, { ok: true, id: job.id });
}

async function listJobs(request: Request, store: MuseStore): Promise<Response> {
  const inbox = await inboxForKey(store, request);
  const jobs = await store.listPending(inbox.id);
  return museJson(200, {
    jobs: jobs.map((job) => ({
      id: job.id,
      seq: job.seq,
      threadId: job.threadId,
      prompt: job.prompt,
      test: job.test,
      kind: job.kind,
      ...(job.context ? { context: job.context } : {}),
      createdAt: job.createdAt,
    })),
  });
}

async function ackJobs(request: Request, store: MuseStore): Promise<Response> {
  const inbox = await inboxForKey(store, request);
  const body = await readJson(request);
  const raw = Array.isArray(body.ids) ? body.ids : [];
  const ids = raw.filter((id): id is string => typeof id === "string" && JOB_ID.test(id));
  if (ids.length === 0) throw new RelayError(400, "job ids are missing");
  const acked = await store.ack(inbox.id, ids);
  return museJson(200, { ok: true, acked });
}

async function postResult(request: Request, store: MuseStore): Promise<Response> {
  const inbox = await inboxForKey(store, request);
  const body = await readJson(request);
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!JOB_ID.test(id)) throw new RelayError(400, "job id is missing");
  // Chunked partial streaming: cumulative partial_text + status streaming.
  // A partial never acks; only the final { text } post does.
  const partialRaw = typeof body.partial_text === "string" ? body.partial_text
    : typeof body.partialText === "string" ? body.partialText : "";
  if (body.status === "streaming" || partialRaw) {
    const partial = partialRaw.trim();
    if (!partial) throw new RelayError(400, "partial text is missing");
    if (partial.length > MUSE_RESULT_MAX) throw new RelayError(400, "partial text is too long");
    const saved = await store.setPartial(inbox.id, id, partial);
    if (!saved) throw new RelayError(404, "job not found");
    return museJson(200, { ok: true, status: "streaming" });
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) throw new RelayError(400, "result text is missing");
  if (text.length > MUSE_RESULT_MAX) throw new RelayError(400, "result text is too long");
  const saved = await store.setResult(inbox.id, id, text);
  if (!saved) throw new RelayError(404, "job not found");
  return museJson(200, { ok: true, status: "done" });
}

async function getResult(rawId: string, request: Request, store: MuseStore): Promise<Response> {
  const inbox = await inboxForKey(store, request);
  const id = decodeURIComponent(rawId).trim();
  if (!JOB_ID.test(id)) throw new RelayError(400, "job id is missing");
  const job = await store.getJob(inbox.id, id);
  if (!job) throw new RelayError(404, "job not found");
  if (job.resultText) return museJson(200, { status: "done", text: job.resultText });
  if (job.partialText) {
    return museJson(200, { status: "streaming", partial_text: job.partialText, partialText: job.partialText });
  }
  return museJson(200, { status: "pending" });
}

type InboxRecord = MuseInboxRow;
type JobRecord = MuseJobRow & { inboxId: string; acked: boolean };

/** In-memory store for tests. */
export function memoryMuseStore(): MuseStore & { jobs: JobRecord[] } {
  const inboxes: InboxRecord[] = [];
  const jobs: JobRecord[] = [];
  let seq = 0;
  return {
    jobs,
    async inboxBySub(sub) {
      return inboxes.find((row) => row.googleSub === sub) ?? null;
    },
    async inboxByKeyHash(hash) {
      return inboxes.find((row) => row.keyHash === hash) ?? null;
    },
    async inboxByWatchHash(hash) {
      return inboxes.find((row) => row.watchHash === hash) ?? null;
    },
    async upsertInbox(row) {
      const existing = inboxes.find((item) => item.googleSub === row.googleSub);
      if (existing) {
        existing.email = row.email;
        existing.keyHash = row.keyHash;
        existing.watchHash = row.watchHash;
        return existing;
      }
      const created: InboxRecord = { id: crypto.randomUUID(), ...row };
      inboxes.push(created);
      return created;
    },
    async pendingCount(inboxId) {
      return jobs.filter((job) => job.inboxId === inboxId && !job.acked).length;
    },
    async latestPendingSeq(inboxId) {
      return jobs.filter((job) => job.inboxId === inboxId && !job.acked).reduce((max, job) => Math.max(max, job.seq), 0);
    },
    async insertJob(inboxId, job) {
      seq += 1;
      const row: JobRecord = {
        id: crypto.randomUUID(),
        seq,
        inboxId,
        threadId: job.threadId,
        prompt: job.prompt,
        test: job.test,
        kind: job.kind,
        context: job.context ?? null,
        partialText: null,
        resultText: null,
        createdAt: new Date().toISOString(),
        acked: false,
      };
      jobs.push(row);
      return row;
    },
    async listPending(inboxId) {
      return jobs.filter((job) => job.inboxId === inboxId && !job.acked);
    },
    async getJob(inboxId, id) {
      return jobs.find((job) => job.inboxId === inboxId && job.id === id) ?? null;
    },
    async setPartial(inboxId, id, partialText) {
      const job = jobs.find((item) => item.inboxId === inboxId && item.id === id);
      if (!job || job.acked) return false;
      job.partialText = partialText;
      return true;
    },
    async setResult(inboxId, id, text) {
      const job = jobs.find((item) => item.inboxId === inboxId && item.id === id);
      if (!job) return false;
      job.resultText = text;
      job.acked = true;
      return true;
    },
    async ack(inboxId, ids) {
      let count = 0;
      for (const job of jobs) {
        if (job.inboxId !== inboxId || job.acked || !ids.includes(job.id)) continue;
        job.acked = true;
        count += 1;
      }
      return count;
    },
  };
}

type RestInbox = {
  id: string;
  google_sub: string;
  email: string;
  key_hash: string;
  watch_hash: string;
};

type RestJob = {
  id: string;
  seq: number;
  thread_id: string;
  prompt: string;
  is_test: boolean;
  kind?: string | null;
  context?: unknown;
  partial_text?: string | null;
  result_text?: string | null;
  created_at: string;
};

function asInbox(row: RestInbox): MuseInboxRow {
  return { id: row.id, googleSub: row.google_sub, email: row.email, keyHash: row.key_hash, watchHash: row.watch_hash };
}

function asJob(row: RestJob): MuseJobRow {
  return {
    id: row.id,
    seq: row.seq,
    threadId: row.thread_id,
    prompt: row.prompt,
    test: row.is_test,
    kind: row.kind === "composer-draft" ? "composer-draft"
      : row.kind === "muse-summary" ? "muse-summary" : "job",
    context: sanitizeMuseContext(row.context),
    partialText: row.partial_text ?? null,
    resultText: row.result_text ?? null,
    createdAt: row.created_at,
  };
}

/** Service-role PostgREST access. RLS blocks everyone else. */
export function restMuseStore(supabaseUrl: string, serviceKey: string): MuseStore {
  const rest = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`muse store ${response.status}: ${detail}`);
    }
    return response;
  };

  const oneInbox = async (query: string): Promise<MuseInboxRow | null> => {
    const response = await rest(`muse_inboxes?${query}&select=id,google_sub,email,key_hash,watch_hash&limit=1`);
    const rows = (await response.json()) as RestInbox[];
    return rows[0] ? asInbox(rows[0]) : null;
  };

  return {
    inboxBySub: (sub) => oneInbox(`google_sub=eq.${encodeURIComponent(sub)}`),
    inboxByKeyHash: (hash) => oneInbox(`key_hash=eq.${encodeURIComponent(hash)}`),
    inboxByWatchHash: (hash) => oneInbox(`watch_hash=eq.${encodeURIComponent(hash)}`),
    async upsertInbox(row) {
      const response = await rest("muse_inboxes?on_conflict=google_sub", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({
          google_sub: row.googleSub,
          email: row.email.toLowerCase(),
          key_hash: row.keyHash,
          watch_hash: row.watchHash,
          rotated_at: new Date().toISOString(),
        }),
      });
      const rows = (await response.json()) as RestInbox[];
      if (!rows[0]) throw new Error("muse inbox upsert returned no row");
      return asInbox(rows[0]);
    },
    async pendingCount(inboxId) {
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&acked_at=is.null&select=id`,
        { headers: { Prefer: "count=exact" } },
      );
      const range = response.headers.get("content-range");
      const total = range?.split("/")[1];
      if (total && total !== "*") return Number(total) || 0;
      const rows = (await response.json()) as unknown[];
      return rows.length;
    },
    async latestPendingSeq(inboxId) {
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&acked_at=is.null&select=seq&order=seq.desc&limit=1`,
      );
      const rows = (await response.json()) as { seq: number }[];
      return rows[0]?.seq ?? 0;
    },
    async insertJob(inboxId, job) {
      const response = await rest("muse_jobs", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          inbox_id: inboxId,
          thread_id: job.threadId,
          prompt: job.prompt,
          is_test: job.test,
          kind: job.kind,
          context: job.context ?? null,
        }),
      });
      const rows = (await response.json()) as RestJob[];
      if (!rows[0]) throw new Error("muse job insert returned no row");
      return asJob(rows[0]);
    },
    async listPending(inboxId) {
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&acked_at=is.null&select=id,seq,thread_id,prompt,is_test,kind,context,partial_text,result_text,created_at&order=seq.asc`,
      );
      return ((await response.json()) as RestJob[]).map(asJob);
    },
    async getJob(inboxId, id) {
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&id=eq.${encodeURIComponent(id)}&select=id,seq,thread_id,prompt,is_test,kind,context,partial_text,result_text,created_at&limit=1`,
      );
      const rows = (await response.json()) as RestJob[];
      return rows[0] ? asJob(rows[0]) : null;
    },
    async setPartial(inboxId, id, partialText) {
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&id=eq.${encodeURIComponent(id)}&acked_at=is.null`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ partial_text: partialText, partial_at: new Date().toISOString() }),
        },
      );
      const rows = (await response.json()) as unknown[];
      return rows.length > 0;
    },
    async setResult(inboxId, id, text) {
      const now = new Date().toISOString();
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&id=eq.${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ result_text: text, result_at: now, acked_at: now }),
        },
      );
      const rows = (await response.json()) as unknown[];
      return rows.length > 0;
    },
    async ack(inboxId, ids) {
      const list = ids.map((id) => `"${id}"`).join(",");
      const response = await rest(
        `muse_jobs?inbox_id=eq.${encodeURIComponent(inboxId)}&acked_at=is.null&id=in.(${list})`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ acked_at: new Date().toISOString() }),
        },
      );
      const rows = (await response.json()) as unknown[];
      return rows.length;
    },
  };
}
