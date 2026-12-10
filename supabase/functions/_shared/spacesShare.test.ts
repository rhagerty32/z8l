import assert from "node:assert/strict";
import test from "node:test";
import { constantTimeEqual, handleSpacesShare, spacesCaller, supabaseShareDb, type ShareDb, type SpacesShareDeps } from "./spacesShare.ts";
import { spacesClaims } from "./spacesSession.ts";
import { signHs256 } from "./jwt.ts";
import type { R2Ops } from "./r2.ts";
import { fakeFetch, json } from "./testKit.ts";

const SECRET = "test-secret-at-least-32-characters-long!!";
const NOW = 1_800_000_000;
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SPACE = "0b7c1f0e-8f5a-4d1e-9a51-1c2d3e4f5a6b";
const K = "a".repeat(64);
const SHA = "b".repeat(64);
const BLOB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type Rec = { fn: string; args: Record<string, unknown> }[];
function fakeDb(answers: Record<string, unknown>, rec: Rec): ShareDb {
  return async (fn, args) => {
    rec.push({ fn, args });
    const a = answers[fn];
    return typeof a === "function" ? (a as (x: unknown) => unknown)(args) : a;
  };
}
function fakeR2(log: string[], over: Partial<R2Ops> = {}): R2Ops {
  return {
    presignPut: async (key, size, sha) => (log.push(`put ${key} ${size} ${sha}`), { url: `https://r2/${key}?sig`, method: "PUT", headers: { "content-length": String(size) }, expiresAt: NOW + 60 }),
    presignGet: async (key) => (log.push(`get ${key}`), { url: `https://r2/${key}?sig`, method: "GET", headers: {}, expiresAt: NOW + 60 }),
    verify: async (key) => (log.push(`head ${key}`), true),
    copy: async (a, b) => void log.push(`copy ${a} ${b}`),
    remove: async (key) => void log.push(`del ${key}`),
    ...over,
  };
}
async function token(over: Record<string, unknown> = {}) {
  return signHs256({ ...spacesClaims(USER, "ryan@spotparking.com", NOW), ...over }, SECRET);
}
function deps(db: ShareDb, r2: R2Ops, over: Partial<SpacesShareDeps> = {}): SpacesShareDeps {
  return { jwtSecret: SECRET, ingestKey: "ingest-key-xyz", db, r2, nowSec: () => NOW, ...over };
}
async function call(route: string, body: unknown, d: SpacesShareDeps, auth?: string) {
  const res = await handleSpacesShare(
    new Request(`https://p.supabase.co/functions/v1/spaces-share/${route}`, {
      method: "POST",
      headers: { authorization: auth ?? `Bearer ${await token()}` },
      body: JSON.stringify(body),
    }),
    d,
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("caller must hold a Spaces JWT: our issuer, z8l=spaces, authenticated, unexpired, right secret", async () => {
  assert.equal((await spacesCaller(`Bearer ${await token()}`, SECRET, NOW)).userId, USER);
  await assert.rejects(spacesCaller(`Bearer ${await token({ iss: "other" })}`, SECRET, NOW));
  await assert.rejects(spacesCaller(`Bearer ${await token({ z8l: "relay" })}`, SECRET, NOW));
  await assert.rejects(spacesCaller(`Bearer ${await token({ role: "service_role" })}`, SECRET, NOW));
  await assert.rejects(spacesCaller(`Bearer ${await token({ exp: NOW - 1 })}`, SECRET, NOW));
  await assert.rejects(spacesCaller(`Bearer ${await signHs256(spacesClaims(USER, "a@b.c", NOW), "x".repeat(40))}`, SECRET, NOW));
  const rec: Rec = [];
  const r = await call("plan", { space_id: SPACE, items: [] }, deps(fakeDb({}, rec), fakeR2([])), "Bearer google-access-token");
  assert.equal(r.status, 401);
  assert.equal(rec.length, 0, "no database call without a valid caller");
});

test("not configured -> 500 without touching anything; GET -> 405; unknown route -> 404", async () => {
  assert.equal((await call("plan", { space_id: SPACE, items: [] }, deps(fakeDb({}, []), fakeR2([]), { db: null }))).status, 500);
  const res = await handleSpacesShare(new Request("https://p/functions/v1/spaces-share/plan"), deps(fakeDb({}, []), fakeR2([])));
  assert.equal(res.status, 405);
  assert.equal((await call("nope", { space_id: SPACE }, deps(fakeDb({}, []), fakeR2([])))).status, 404);
});

test("plan: user id comes from the JWT, never the body; presigned PUTs only for new blobs", async () => {
  const rec: Rec = [];
  const log: string[] = [];
  const plan = [
    { msg_key: K, status: "upload", body: { blob_id: BLOB, have: false, key: `objects/${SPACE}/${SHA}.1` },
      attachments: [{ idx: 0, blob_id: BLOB, have: true }, { idx: 1, blob_id: BLOB, have: false, key: `objects/${SPACE}/${"d".repeat(64)}.1` }, { idx: 2, skipped: "too_large" }] },
    { msg_key: "e".repeat(64), status: "have" },
  ];
  const items = [{ msg_key: K, body: { sha256: SHA, size: 900 }, attachments: [{ idx: 0, sha256: SHA, size: 5 }, { idx: 1, sha256: "d".repeat(64), size: 7000 }, { idx: 2, sha256: SHA, size: 9e7 }] },
                 { msg_key: "e".repeat(64) }];
  const r = await call("plan", { space_id: SPACE, items, p_user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }, deps(fakeDb({ z8l_share_plan_as: plan }, rec), fakeR2(log)));
  assert.equal(r.status, 200);
  assert.equal(rec[0].fn, "z8l_share_plan_as");
  assert.equal(rec[0].args.p_user, USER);
  assert.equal(rec[0].args.p_space, SPACE);
  assert.deepEqual(log, [`put objects/${SPACE}/${SHA}.1 900 ${SHA}`, `put objects/${SPACE}/${"d".repeat(64)}.1 7000 ${"d".repeat(64)}`]);
  const out = r.body.items as { body?: { put?: { url: string } }; attachments?: { put?: unknown }[] }[];
  assert.ok(out[0].body?.put?.url.startsWith("https://r2/objects/"));
  assert.equal(out[0].attachments?.[0].put, undefined);
});

test("plan input limits: 50 items, uuid space", async () => {
  const d = deps(fakeDb({ z8l_share_plan_as: [] }, []), fakeR2([]));
  assert.equal((await call("plan", { space_id: SPACE, items: Array.from({ length: 51 }, () => ({ msg_key: K })) }, d)).status, 400);
  assert.equal((await call("plan", { space_id: "x", items: [] }, d)).status, 400);
});

test("commit: HEAD-verifies pending uploads; missing body refuses the row, missing file is marked skipped", async () => {
  const rec: Rec = [];
  const BAD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const FILE_BAD = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const db = fakeDb({
    z8l_blob_pending_as: [
      { blob_id: BLOB, key: `objects/${SPACE}/${SHA}.1`, size: 10, sha256: SHA },
      { blob_id: BAD, key: `objects/${SPACE}/${"1".repeat(64)}.1`, size: 10, sha256: "1".repeat(64) },
      { blob_id: FILE_BAD, key: `objects/${SPACE}/${"2".repeat(64)}.1`, size: 10, sha256: "2".repeat(64) },
    ],
    z8l_share_commit_as: (args: { p_rows: unknown[] }) => ({ committed: args.p_rows.length, rows: [] }),
  }, rec);
  const r2 = fakeR2([], { verify: async (key) => key.includes(SHA) });
  const rows = [
    { msg_key: K, body_blob: BLOB, attachments: [{ idx: 0, blob_id: FILE_BAD }] },
    { msg_key: "9".repeat(64), body_blob: BAD, attachments: [] },
  ];
  const r = await call("commit", { space_id: SPACE, rows }, deps(db, r2));
  assert.equal(r.status, 200);
  const commit = rec.find((c) => c.fn === "z8l_share_commit_as")!;
  const sent = commit.args.p_rows as { msg_key: string; attachments: { blob_id: string | null; skipped_reason?: string }[] }[];
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachments[0].blob_id, null);
  assert.equal(sent[0].attachments[0].skipped_reason, "upload_failed");
  assert.deepEqual((r.body.rows as unknown[]).at(-1), { msg_key: "9".repeat(64), status: "refused", reason: "upload_missing" });
});

test("read: presigned GET for ok blobs (the R2 key itself is not returned); archived passes its reason", async () => {
  const log: string[] = [];
  const db = fakeDb({ z8l_read_as: [{ blob_id: BLOB, status: "ok", key: `pinned/${SPACE}/${SHA}`, enc: "gzip" }, { blob_id: "1".repeat(8) + "-1111-4111-8111-111111111111", status: "archived", reason: "storage" }] }, []);
  const r = await call("read", { space_id: SPACE, blob_ids: [BLOB, "11111111-1111-4111-8111-111111111111"] }, deps(db, fakeR2(log)));
  const blobs = r.body.blobs as Record<string, unknown>[];
  assert.ok(String(blobs[0].url).startsWith("https://r2/pinned/"));
  assert.equal(blobs[0].key, undefined);
  assert.equal(blobs[1].reason, "storage");
  assert.deepEqual(log, [`get pinned/${SPACE}/${SHA}`]);
  assert.equal((await call("read", { space_id: SPACE, blob_ids: Array.from({ length: 21 }, () => BLOB) }, deps(db, fakeR2([])))).status, 400);
});

test("pin: copies objects/ -> pinned/ before recording; a failed copy records nothing", async () => {
  const rec: Rec = [];
  const log: string[] = [];
  const db = fakeDb({ z8l_pin_plan_as: { status: "ok", copies: [{ blob_id: BLOB, from_key: `objects/${SPACE}/${SHA}.1`, to_key: `pinned/${SPACE}/${SHA}` }] }, z8l_pin_as: { status: "pinned" } }, rec);
  const r = await call("pin", { space_id: SPACE, msg_key: K }, deps(db, fakeR2(log)));
  assert.equal(r.body.status, "pinned");
  assert.deepEqual(log, [`copy objects/${SPACE}/${SHA}.1 pinned/${SPACE}/${SHA}`]);
  assert.deepEqual(rec.map((c) => c.fn), ["z8l_pin_plan_as", "z8l_pin_as"]);
  const rec2: Rec = [];
  const failing = await call("pin", { space_id: SPACE, msg_key: K }, deps(fakeDb({ z8l_pin_plan_as: { status: "ok", copies: [{ from_key: "a", to_key: "b" }] } }, rec2), fakeR2([], { copy: async () => { throw new Error("storage copy 500"); } })));
  assert.equal(failing.status, 500);
  assert.deepEqual(rec2.map((c) => c.fn), ["z8l_pin_plan_as"]);
  const archived = await call("pin", { space_id: SPACE, msg_key: K }, deps(fakeDb({ z8l_pin_plan_as: { status: "archived" } }, []), fakeR2([])));
  assert.equal(archived.body.status, "archived");
});

test("unpin uses the unpin plan and copies back to objects/", async () => {
  const rec: Rec = [];
  const log: string[] = [];
  const db = fakeDb({ z8l_unpin_plan_as: { status: "ok", copies: [{ from_key: `pinned/${SPACE}/${SHA}`, to_key: `objects/${SPACE}/${SHA}.2` }] }, z8l_unpin_as: { status: "unpinned" } }, rec);
  const r = await call("unpin", { space_id: SPACE, msg_key: K, blob_id: BLOB }, deps(db, fakeR2(log)));
  assert.equal(r.body.status, "unpinned");
  assert.equal(rec[0].args.p_blob, BLOB);
  assert.deepEqual(log, [`copy pinned/${SPACE}/${SHA} objects/${SPACE}/${SHA}.2`]);
});

test("override, unshare, contribute and leave routes pass the JWT user to the *_as RPCs", async () => {
  const rec: Rec = [];
  const d = deps(fakeDb({}, rec), fakeR2([]));
  await call("exclude", { space_id: SPACE, items: [{ key_type: "message", key: K }] }, d);
  await call("restore", { space_id: SPACE, key: K }, d);
  await call("manual-add", { space_id: SPACE, msg_keys: [K] }, d);
  await call("unshare", { space_id: SPACE, msg_keys: [K] }, d);
  await call("contribute", { space_id: SPACE, on: false }, d);
  await call("leave", { space_id: SPACE, new_owner: BLOB }, d);
  assert.deepEqual(rec.map((c) => c.fn), ["z8l_override_exclude_as", "z8l_override_restore_as", "z8l_override_manual_add_as", "z8l_unshare_as", "z8l_space_set_contribute_as", "z8l_space_leave_as"]);
  assert.ok(rec.every((c) => c.args.p_user === USER && c.args.p_space === SPACE));
  assert.equal((await call("manual-add", { space_id: SPACE, msg_keys: ["nothex"] }, d)).status, 400);
  assert.equal((await call("contribute", { space_id: SPACE, on: "yes" }, d)).status, 400);
});

test("gc: ingest key only (a user JWT is refused); deletes, then reports done keys", async () => {
  const rec: Rec = [];
  const log: string[] = [];
  const keys = [`objects/${SPACE}/${SHA}.1`, `pinned/${SPACE}/${SHA}`];
  const db = fakeDb({ z8l_blob_gc_next: keys, z8l_blob_gc_done: 2 }, rec);
  assert.equal((await call("gc", {}, deps(db, fakeR2(log)))).status, 401);
  const r = await call("gc", { cron: "gc" }, deps(db, fakeR2(log)), "Bearer ingest-key-xyz");
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, 2);
  assert.deepEqual(log, keys.map((k) => `del ${k}`));
  assert.deepEqual(rec.at(-1)?.args, { p_keys: keys });
  assert.equal(constantTimeEqual("a", "ab"), false);
});

test("db errors map to people-facing statuses without leaking SQL", async () => {
  const f = (code: string, status = 400) => fakeFetch({ "https://p/rest/v1/rpc/": () => json({ code, message: "not a member of this Space" }, status) }).fn;
  await assert.rejects(supabaseShareDb("https://p", "svc", f("42501", 403))("z8l_read_as", {}), (e: { status?: number }) => e.status === 403);
  await assert.rejects(supabaseShareDb("https://p", "svc", f("22023"))("z8l_read_as", {}), (e: { status?: number }) => e.status === 400);
  await assert.rejects(supabaseShareDb("https://p", "svc", f("XX000", 500))("z8l_read_as", {}), (e: { status?: number; message?: string }) => e.status === 502 && !String(e.message).includes("member"));
  const ok = fakeFetch({ "https://p/rest/v1/rpc/z8l_read_as": () => json([]) });
  await supabaseShareDb("https://p", "svc", ok.fn)("z8l_read_as", { a: 1 });
  assert.equal((ok.calls[0].init?.headers as Record<string, string>).Authorization, "Bearer svc");
});
