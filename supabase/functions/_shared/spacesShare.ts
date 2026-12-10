/**
 * Collaborative Spaces: the only path between the app and the shared R2 bucket. The app calls with the
 * per-user PostgREST JWT from spaces-session; this checks it, does the membership and eligibility work in
 * Postgres (service-role `*_as` RPCs, which re-check membership themselves), and hands back short-lived
 * presigned URLs. R2 credentials never leave the function. Routes (all POST, JSON):
 *   /plan     {space_id, items}       dedupe in Postgres, presigned PUTs for new blobs
 *   /commit   {space_id, rows}        HEAD-verify uploads, then commit rows
 *   /read     {space_id, blob_ids}    presigned GETs (60 s) or archived reasons
 *   /unshare  {space_id, msg_keys}    drop my copy (Trash, delete, rule change)
 *   /exclude  {space_id, items}       remove for everyone and block
 *   /restore  {space_id, key}         lift my exclusion
 *   /manual-add {space_id, msg_keys}  audited hand-add of exact messages
 *   /contribute {space_id, on}
 *   /pin, /unpin {space_id, msg_key, blob_id?}  CopyObject between objects/ and pinned/
 *   /leave    {space_id, new_owner?}
 *   /gc       cron only (ingest key): delete queued R2 keys
 */
import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { verifyHs256 } from "./jwt.ts";
import type { Presigned, R2Ops } from "./r2.ts";
import { jsonResponse } from "./register.ts";
import { SPACES_JWT_ISSUER } from "./spacesSession.ts";

export type ShareDb = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export type SpacesShareDeps = {
  jwtSecret: string | null;
  ingestKey: string | null;
  db: ShareDb | null;
  r2: R2Ops | null;
  nowSec(): number;
  log?: (message: string) => void;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[0-9a-f]{64}$/;
const MAX_BODY_BYTES = 512 * 1024;

type Json = Record<string, unknown>;

function uuid(value: unknown, what: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new RelayError(400, `bad ${what}`);
  return value.toLowerCase();
}
function keys(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > max || !value.every((k) => typeof k === "string" && KEY.test(k))) {
    throw new RelayError(400, "bad msg_keys");
  }
  return value as string[];
}
function list(value: unknown, max: number, what: string): Json[] {
  if (!Array.isArray(value) || value.length > max || !value.every((v) => v && typeof v === "object" && !Array.isArray(v))) {
    throw new RelayError(400, `bad ${what}`);
  }
  return value as Json[];
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** The caller: the spaces-session JWT (HS256, our issuer, role authenticated). */
export async function spacesCaller(authorization: string | null, secret: string, nowSec: number): Promise<{ userId: string; email: string }> {
  const claims = await verifyHs256(bearer(authorization), secret, nowSec);
  if (claims.iss !== SPACES_JWT_ISSUER || claims.z8l !== "spaces" || claims.role !== "authenticated") throw new RelayError(401, "not a Spaces token");
  if (typeof claims.sub !== "string" || !UUID.test(claims.sub)) throw new RelayError(401, "not a Spaces token");
  return { userId: claims.sub.toLowerCase(), email: typeof claims.email === "string" ? claims.email : "" };
}

function route(request: Request): string {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const last = path.split("/").pop() ?? "";
  return last === "spaces-share" ? "" : last;
}

async function readJson(request: Request): Promise<Json> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new RelayError(413, "request too large");
  try {
    const parsed = JSON.parse(text || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    return parsed as Json;
  } catch {
    throw new RelayError(400, "bad json");
  }
}

const ok = (value: unknown) => jsonResponse(200, value ?? null);

function putFor(p: Presigned) {
  return { url: p.url, headers: p.headers, expires_at: p.expiresAt };
}

/** Attach presigned PUTs to every planned upload slot (the SQL plan already reserved the blob rows). */
async function signPlan(plan: unknown, items: Json[], r2: R2Ops): Promise<unknown> {
  if (!Array.isArray(plan)) return plan;
  const byKey = new Map(items.map((it) => [it.msg_key as string, it]));
  for (const row of plan as Json[]) {
    if (row.status !== "upload") continue;
    const item = byKey.get(row.msg_key as string);
    const body = row.body as Json | undefined;
    if (body && body.have === false && typeof body.key === "string") {
      const src = item?.body as Json;
      body.put = putFor(await r2.presignPut(body.key, Number(src.size), String(src.sha256)));
    }
    for (const att of (row.attachments as Json[] | undefined) ?? []) {
      if (att.have !== false || typeof att.key !== "string") continue;
      const src = ((item?.attachments as Json[]) ?? []).find((a) => Number(a.idx) === Number(att.idx));
      if (!src) continue;
      att.put = putFor(await r2.presignPut(att.key, Number(src.size), String(src.sha256)));
    }
  }
  return plan;
}

/** HEAD-verify every blob these rows reference that is still uncommitted; rows whose bytes are missing go back unsent. */
async function verifyUploads(rows: Json[], userId: string, spaceId: string, db: ShareDb, r2: R2Ops) {
  const ids = new Set<string>();
  for (const r of rows) {
    if (typeof r.body_blob === "string") ids.add(r.body_blob);
    for (const a of (r.attachments as Json[] | undefined) ?? []) if (typeof a.blob_id === "string") ids.add(a.blob_id);
  }
  if (ids.size === 0) return { rows, missing: [] as string[] };
  for (const id of ids) uuid(id, "blob id");
  const pending = (await db("z8l_blob_pending_as", { p_user: userId, p_space: spaceId, p_blob_ids: [...ids] })) as Json[];
  const bad = new Set<string>();
  await Promise.all(
    (pending ?? []).map(async (p) => {
      const ok = await r2.verify(String(p.key), Number(p.size), String(p.sha256)).catch(() => false);
      if (!ok) bad.add(String(p.blob_id));
    }),
  );
  const kept: Json[] = [];
  const missing: string[] = [];
  for (const r of rows) {
    if (typeof r.body_blob === "string" && bad.has(r.body_blob)) {
      missing.push(String(r.msg_key));
      continue;
    }
    const atts = ((r.attachments as Json[] | undefined) ?? []).map((a) =>
      typeof a.blob_id === "string" && bad.has(a.blob_id) ? { ...a, blob_id: null, skipped_reason: "upload_failed" } : a,
    );
    kept.push({ ...r, attachments: atts });
  }
  return { rows: kept, missing };
}

export async function handleSpacesShare(request: Request, deps: SpacesShareDeps): Promise<Response> {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  const name = route(request);
  try {
    if (!deps.db || !deps.r2) throw new RelayError(500, "shared Spaces are not configured");
    const db = deps.db;
    const r2 = deps.r2;
    if (name === "gc") {
      if (!deps.ingestKey) throw new RelayError(500, "shared Spaces are not configured");
      const presented = bearer(request.headers.get("authorization"));
      if (!constantTimeEqual(presented, deps.ingestKey)) throw new RelayError(401, "bad ingest key");
      const batch = ((await db("z8l_blob_gc_next", { p_limit: 200 })) as string[]) ?? [];
      const done: string[] = [];
      for (const key of batch) {
        try {
          await r2.remove(key);
          done.push(key);
        } catch {
          // stays queued; retried on the next run (attempts capped in SQL)
        }
      }
      if (done.length) await db("z8l_blob_gc_done", { p_keys: done });
      return jsonResponse(200, { deleted: done.length, queued: batch.length - done.length });
    }
    if (!deps.jwtSecret) throw new RelayError(500, "shared Spaces are not configured");
    const me = await spacesCaller(request.headers.get("authorization"), deps.jwtSecret, deps.nowSec());
    const body = await readJson(request);
    const space = uuid(body.space_id, "space_id");
    const as = { p_user: me.userId, p_space: space };
    switch (name) {
      case "plan": {
        const items = list(body.items, 50, "items");
        const plan = await db("z8l_share_plan_as", { ...as, p_items: items });
        return jsonResponse(200, { items: await signPlan(plan, items, r2) });
      }
      case "commit": {
        const rows = list(body.rows, 50, "rows");
        const checked = await verifyUploads(rows, me.userId, space, db, r2);
        const result = (checked.rows.length ? await db("z8l_share_commit_as", { ...as, p_rows: checked.rows }) : { committed: 0, rows: [] }) as Json;
        const refused = checked.missing.map((k) => ({ msg_key: k, status: "refused", reason: "upload_missing" }));
        return jsonResponse(200, { ...result, rows: [...((result.rows as Json[]) ?? []), ...refused] });
      }
      case "read": {
        const ids = (Array.isArray(body.blob_ids) ? body.blob_ids : []).map((id) => uuid(id, "blob id"));
        if (ids.length === 0 || ids.length > 20) throw new RelayError(400, "bad blob_ids");
        const rows = ((await db("z8l_read_as", { ...as, p_blob_ids: ids })) as Json[]) ?? [];
        for (const row of rows) {
          if (row.status === "ok" && typeof row.key === "string") {
            const get = await r2.presignGet(row.key);
            row.url = get.url;
            row.expires_at = get.expiresAt;
            delete row.key;
          }
        }
        return jsonResponse(200, { blobs: rows });
      }
      case "unshare":
        return ok(await db("z8l_unshare_as", { ...as, p_msg_keys: keys(body.msg_keys, 500) }));
      case "exclude":
        return ok(await db("z8l_override_exclude_as", { ...as, p_items: list(body.items, 200, "items") }));
      case "restore": {
        if (typeof body.key !== "string" || body.key.length > 320) throw new RelayError(400, "bad key");
        return ok(await db("z8l_override_restore_as", { ...as, p_key: body.key }));
      }
      case "manual-add":
        return ok(await db("z8l_override_manual_add_as", { ...as, p_msg_keys: keys(body.msg_keys, 200) }));
      case "contribute":
        if (typeof body.on !== "boolean") throw new RelayError(400, "bad on");
        return ok(await db("z8l_space_set_contribute_as", { ...as, p_on: body.on }));
      case "pin":
      case "unpin": {
        const msgKey = keys([body.msg_key], 1)[0];
        const blob = body.blob_id == null ? null : uuid(body.blob_id, "blob_id");
        const args = { ...as, p_msg_key: msgKey, p_blob: blob };
        const plan = (await db(name === "pin" ? "z8l_pin_plan_as" : "z8l_unpin_plan_as", args)) as Json;
        if (plan?.status !== "ok") return jsonResponse(200, plan);
        for (const c of (plan.copies as Json[]) ?? []) await r2.copy(String(c.from_key), String(c.to_key));
        return ok(await db(name === "pin" ? "z8l_pin_as" : "z8l_unpin_as", args));
      }
      case "leave": {
        const newOwner = body.new_owner == null ? null : uuid(body.new_owner, "new_owner");
        return ok(await db("z8l_space_leave_as", { ...as, p_new_owner: newOwner }));
      }
      default:
        throw new RelayError(404, "unknown route");
    }
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`${name || "root"} failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.(`${name || "root"} failed: unexpected error`);
    return jsonResponse(500, { error: "internal error" });
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Service-role RPC over PostgREST. Postgres errors map to client errors without leaking SQL. */
export function supabaseShareDb(supabaseUrl: string, serviceKey: string, fetchFn: FetchLike = (u, i) => fetch(u, i)): ShareDb {
  return async (fn, args) => {
    let response: Response;
    try {
      response = await fetchFn(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
    } catch {
      throw new RelayError(503, "could not reach the database");
    }
    if (response.ok) {
      const text = await response.text();
      return text ? JSON.parse(text) : null;
    }
    let detail: { code?: string; message?: string } = {};
    try {
      detail = await response.json();
    } catch {
      // ignore
    }
    // 42501 = not a member / not allowed; 22023 = bad input. Their messages are written for people.
    if (detail.code === "42501" || detail.code === "28000") throw new RelayError(403, String(detail.message ?? "not allowed").slice(0, 200));
    if (detail.code === "22023" || detail.code === "23514") throw new RelayError(400, String(detail.message ?? "bad request").slice(0, 200));
    if (detail.code === "23505") throw new RelayError(409, "already exists");
    throw new RelayError(502, `database ${response.status}`);
  };
}
