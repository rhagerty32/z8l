import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SharedSpaces, SHARED_ROUTES, SHARED_RPCS, type SharedCloud } from "./sharedSpaces.js";
import { SharedSpacesDb } from "./sharedSpacesDb.js";
import {
  addrExcluded,
  commitRow,
  msgKeyFor,
  normEmail,
  packBody,
  shareRefusal,
  sharedBodyOf,
  unpackBody,
  type ShareContext,
  type ThreadFace,
} from "./sharedSpacesLogic.js";
import type { Message } from "./types.js";

const NOW = Date.parse("2026-12-10T19:00:00Z");
const SPACE = "0b7c1f0e-8f5a-4d1e-9a51-1c2d3e4f5a6b";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function msg(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    conversationID: "t1",
    from: "carly@evolutionpgs.com",
    sentAt: "2026-12-08T17:00:00Z",
    body: "Looping in Ashley for the signed schedule.",
    recipientEmails: ["ryan@spotparking.com", "ashley@evolutionpgs.com"],
    attachments: [],
    rfcMessageID: "CAF123@mail.gmail.com",
    gmailMessageID: "g1",
    isPartial: false,
    ...over,
  };
}
const face = (over: Partial<ThreadFace> = {}): ThreadFace => ({ threadId: "t1", subject: "Re: Fees & Revenue Share", mailbox: "inbox", reason: "rule", ...over });
function ctx(over: Partial<ShareContext> = {}): ShareContext {
  return {
    rules: { domains: ["evolutionpgs.com"], emails: ["marcus.hale.ops@gmail.com"], exclusions: ["noreply@"] },
    orgDomain: "spotparking.com",
    ownAddresses: ["ryan@spotparking.com", "ryan@parkrevpass.com"],
    nowMs: NOW,
    manualKeys: new Set(),
    excludedKeys: new Set(),
    ...over,
  };
}

test("msg_key: SHA-256 of the lowercased Message-ID without brackets; stable fallback without one", () => {
  assert.equal(msgKeyFor(msg({ rfcMessageID: "<CAF123@Mail.Gmail.com>" }), "x"), sha("caf123@mail.gmail.com"));
  const a = msgKeyFor(msg({ rfcMessageID: undefined, recipientEmails: ["b@x.com", "a@x.com"] }), "Subj");
  const b = msgKeyFor(msg({ rfcMessageID: undefined, recipientEmails: ["A@x.com", "b@x.com"] }), "Subj");
  assert.equal(a, b);
  assert.notEqual(a, msgKeyFor(msg({ rfcMessageID: undefined }), "Other"));
});

test("eligibility: rule match from an external Space domain is shared", () => {
  const m = msg();
  assert.equal(shareRefusal(m, face(), msgKeyFor(m, "s"), ctx()), null);
});

test("eligibility: hard refusals (draft, scheduled, Trash/Spam, Bcc, own aliases, internal-only); age does not refuse", () => {
  const k = "k".repeat(64);
  assert.equal(shareRefusal(msg({ isDraft: true }), face(), k, ctx()), "draft");
  assert.equal(shareRefusal(msg({ scheduledAt: "2026-12-11T00:00:00Z" }), face(), k, ctx()), "draft");
  assert.equal(shareRefusal(msg(), face({ mailbox: "trash" }), k, ctx()), "trash");
  assert.equal(shareRefusal(msg(), face({ mailbox: "spam" }), k, ctx()), "trash");
  assert.equal(shareRefusal(msg({ sentAt: "2020-01-01T00:00:00Z" }), face(), k, ctx()), null);
  assert.equal(shareRefusal(msg({ recipientEmails: ["ashley@evolutionpgs.com"] }), face(), k, ctx()), "bcc");
  assert.equal(shareRefusal(msg({ from: "ryan@spotparking.com", recipientEmails: ["ryan@parkrevpass.com"] }), face(), k, ctx()), "own");
  const internal = msg({ from: "tanner@spotparking.com", recipientEmails: ["ryan@spotparking.com"] });
  assert.equal(shareRefusal(internal, face(), k, ctx({ rules: { domains: [], emails: ["tanner@spotparking.com"], exclusions: [] } })), "internal_only");
});

test("eligibility: exclusion beats manual add beats rules; manual add is exact-key only; internal never", () => {
  const internal = msg({ from: "tanner@spotparking.com", recipientEmails: ["ryan@spotparking.com"] });
  const ik = msgKeyFor(internal, "s");
  assert.equal(shareRefusal(internal, face({ reason: "manual" }), ik, ctx({ manualKeys: new Set([ik]) })), "internal_only");
  const m = msg({ from: "pat@otherco.com", recipientEmails: ["ryan@spotparking.com"] });
  const key = msgKeyFor(m, "s");
  assert.equal(shareRefusal(m, face({ reason: "manual" }), key, ctx()), "no_rule_match");
  assert.equal(shareRefusal(m, face({ reason: "manual" }), key, ctx({ manualKeys: new Set([key]) })), null);
  assert.equal(shareRefusal(m, face({ reason: "manual" }), key, ctx({ manualKeys: new Set([key]), excludedKeys: new Set([key]) })), "excluded");
  const reply = msg({ rfcInReplyTo: "parent@x" });
  assert.equal(shareRefusal(reply, face(), msgKeyFor(reply, "s"), ctx({ excludedKeys: new Set([sha("parent@x")]) })), "excluded");
  assert.equal(shareRefusal(msg({ from: "noreply@evolutionpgs.com", recipientEmails: ["ryan@spotparking.com"] }), face(), key, ctx({ rules: { domains: ["evolutionpgs.com"], emails: [], exclusions: ["noreply@"] } })), "no_rule_match");
  assert.equal(addrExcluded({ domains: [], emails: [], exclusions: ["@mail.evolutionpgs.com"] }, "x@a.mail.evolutionpgs.com"), true);
});

test("body: own words only (no quoted history, no raw MIME); gzip is deterministic for dedupe", () => {
  const m = msg({ quotedBody: "> old thread", rawHtmlBody: "<html>raw</html>", htmlBody: "<p>Looping in Ashley</p>" });
  const body = sharedBodyOf(m);
  assert.deepEqual(body, { v: 1, text: "Looping in Ashley for the signed schedule.", html: "<p>Looping in Ashley</p>" });
  assert.ok(!JSON.stringify(body).includes("old thread") && !JSON.stringify(body).includes("raw"));
  const a = packBody(body);
  assert.equal(a.sha256, packBody(body).sha256);
  assert.deepEqual(unpackBody(a.bytes, "gzip"), body);
  assert.equal(unpackBody(Buffer.from("junk"), "gzip"), null);
});

test("commit row never carries Bcc; addresses lowercased", () => {
  const row = commitRow(msg({ bccEmails: ["secret@x.com"], from: "Carly@EvolutionPGS.com" }), face(), "a".repeat(64), "b".repeat(64), "rule");
  assert.ok(!JSON.stringify(row).includes("secret@x.com"));
  assert.equal(row.from_addr, "carly@evolutionpgs.com");
  assert.equal(normEmail("Le.Na+z8l@GMAIL.com"), "lena@gmail.com");
});

test("renderer can only reach allow-listed RPCs and share routes", async () => {
  assert.ok(SHARED_RPCS.has("z8l_space_invite") && !SHARED_RPCS.has("z8l_share_commit_as"));
  assert.ok(SHARED_ROUTES.has("exclude") && !SHARED_ROUTES.has("gc") && !SHARED_ROUTES.has("commit"));
  const engine = new SharedSpaces(deps(fakeCloud({}).cloud, new SharedSpacesDb(":memory:")));
  assert.equal((await engine.rpc("z8l_share_commit_as", {})).ok, false);
  assert.equal((await engine.route("gc", {})).ok, false);
});

type Call = { kind: "json" | "share"; path: string; body?: unknown };
function fakeCloud(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Call[] = [];
  const cloud: SharedCloud = {
    async json(path, init) {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ kind: "json", path, body });
      const hit = Object.keys(routes).find((p) => path.startsWith(p));
      return { ok: true, data: hit ? routes[hit](body) : [], userId: ME, hd: "spotparking.com" };
    },
    async share(route, body) {
      calls.push({ kind: "share", path: route, body });
      const hit = routes[`share:${route}`];
      return { ok: true, data: hit ? hit(body) : {} };
    },
  };
  return { cloud, calls };
}
function deps(cloud: SharedCloud, db: SharedSpacesDb, over: Record<string, unknown> = {}) {
  return {
    cloud,
    db,
    readThread: () => [msg(), msg({ id: "m2", rfcMessageID: "draft@x", isDraft: true }), msg({ id: "m3", rfcMessageID: "bcc@x", recipientEmails: ["ashley@evolutionpgs.com"] })],
    hydrate: async () => {},
    attachmentBytes: async () => new Uint8Array([1, 2, 3]),
    ownAddresses: () => ["ryan@spotparking.com"],
    upload: async () => true,
    download: async () => null,
    nowMs: () => NOW,
    ...over,
  };
}
const spaceRows = {
  "shared_space_members": () => [{ space_id: SPACE, user_id: ME, email: "ryan@spotparking.com", role: "owner", status: "active", contribute: true }],
  "shared_space_invites": () => [],
  "shared_spaces": () => [{ id: SPACE, name: "EPGS", org_domain: "spotparking.com", rules: { domains: ["evolutionpgs.com"], emails: [], exclusions: [] } }],
  "rpc/z8l_space_stats": () => [],
  "rpc/z8l_space_storage": () => [{ space_bytes_hot: 0 }],
};

test("pull flattens an invite preview onto the row the join dialog reads", async () => {
  const db = new SharedSpacesDb(":memory:");
  const inviteId = "30000000-0000-4000-8000-000000000001";
  const other = "11111111-1111-4111-8111-111111111111";
  const preview = {
    invite_id: inviteId,
    space_id: other,
    name: "EPGS",
    description: "Evolution Parking",
    org_domain: "spotparking.com",
    inviter_email: "ryan@spotparking.com",
    member_count: 4,
    rules: { domains: ["evolutionpgs.com"], emails: [], exclusions: [] },
  };
  const f = fakeCloud({
    ...spaceRows,
    "shared_space_members": () => [],
    "shared_space_invites": () => [{ id: inviteId, space_id: other, status: "pending", invited_email: "cooper@spotparking.com" }],
    "rpc/z8l_space_invite_preview": () => [preview],
  });
  const r = await new SharedSpaces(deps(f.cloud, db)).pull();
  assert.ok(r.ok);
  if (!r.ok) return;
  const row = r.snapshot.invites[0];
  assert.equal(row?.name, "EPGS");
  assert.equal((row?.rules as { domains: string[] }).domains[0], "evolutionpgs.com");
  assert.equal(row?.status, "pending");
});

test("pull caches my Spaces; a Space I left is removed from this Mac", async () => {
  const db = new SharedSpacesDb(":memory:");
  const f = fakeCloud({ ...spaceRows, "shared_messages?select=*": () => [{ msg_key: "a".repeat(64), space_id: SPACE, server_updated_at: "2026-12-10T10:00:00Z" }] });
  const engine = new SharedSpaces(deps(f.cloud, db));
  const r = await engine.pull();
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.snapshot.spaces.length, 1);
  assert.equal(r.snapshot.spaces[0].messages.length, 1);
  assert.equal(r.snapshot.spaces[0].me?.role, "owner");
  const gone = new SharedSpaces(deps(fakeCloud({ ...spaceRows, "shared_space_members": () => [{ space_id: SPACE, user_id: ME, status: "left" }] }).cloud, db));
  const after = await gone.pull();
  assert.ok(after.ok && after.snapshot.spaces.length === 0);
  assert.equal(db.rows(SPACE, "message").length, 0);
});

test("sync: only eligible messages are planned, uploaded with the presigned headers, then committed", async () => {
  const db = new SharedSpacesDb(":memory:");
  const uploads: { url: string; headers: Record<string, string>; size: number }[] = [];
  const beats: number[] = [];
  const bodyKey = sha("caf123@mail.gmail.com");
  const f = fakeCloud({
    ...spaceRows,
    "shared_messages?select=msg_key": () => [],
    "share:plan": (body) => {
      const items = (body as { items: { msg_key: string }[] }).items;
      return { items: items.map((it) => ({ msg_key: it.msg_key, status: "upload", body: { blob_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", have: false, key: "objects/x", put: { url: "https://r2/put", headers: { "content-length": "9" } } }, attachments: [] })) };
    },
    "share:commit": (body) => ({ committed: 1, rows: (body as { rows: { msg_key: string }[] }).rows.map((r) => ({ msg_key: r.msg_key, status: "committed" })) }),
  });
  const engine = new SharedSpaces(deps(f.cloud, db, {
    upload: async (url: string, headers: Record<string, string>, bytes: Uint8Array) => (uploads.push({ url, headers, size: bytes.length }), true),
    onShareProgress: (_spaceId: string, done: number, total: number) => beats.push(total <= 0 ? -1 : done),
  }));
  await engine.pull();
  const report = await engine.sync(SPACE, [face()]);
  assert.equal(report.committed, 1);
  assert.equal(report.refused.draft, 1);
  assert.equal(report.refused.bcc, 1);
  const plan = f.calls.find((c) => c.path === "plan")!.body as { items: { msg_key: string }[] };
  assert.deepEqual(plan.items.map((i) => i.msg_key), [bodyKey]);
  assert.equal(uploads.length, 1);
  assert.deepEqual(beats, [2, 3, -1]);
  assert.equal(uploads[0].headers["content-length"], "9");
  const commit = f.calls.find((c) => c.path === "commit")!.body as { rows: Record<string, unknown>[] };
  assert.equal(commit.rows[0].body_blob, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert.ok(!JSON.stringify(commit).includes("bcc"));
  // second run: nothing new to upload
  const again = await engine.sync(SPACE, [face()]);
  assert.equal(again.committed, 0);
  assert.equal(f.calls.filter((c) => c.path === "plan").length, 1);
  // thread no longer matches: my copy is unshared
  const off = await engine.sync(SPACE, []);
  assert.equal(off.unshared, 1);
  assert.deepEqual((f.calls.find((c) => c.path === "unshare")!.body as { msg_keys: string[] }).msg_keys, [bodyKey]);
});

test("sync uploads mail already on this Mac before it loads missing bodies", async () => {
  const db = new SharedSpacesDb(":memory:");
  let loaded = false;
  const order: string[] = [];
  const hydrated: string[][] = [];
  const ready = msg({ id: "ready", conversationID: "t-ready", rfcMessageID: "ready@x" });
  const waiting = () => msg({ id: "wait", conversationID: "t-wait", rfcMessageID: "wait@x", isPartial: !loaded, body: loaded ? "Now loaded." : "" });
  const f = fakeCloud({
    ...spaceRows,
    "shared_messages?select=msg_key": () => [],
    "share:plan": (body) => {
      order.push("plan");
      const items = (body as { items: { msg_key: string }[] }).items;
      return { items: items.map((it) => ({ msg_key: it.msg_key, status: "upload", body: { blob_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", have: false, key: "objects/x", put: { url: "https://r2/put", headers: { "content-length": "9" } } }, attachments: [] })) };
    },
    "share:commit": (body) => ({ committed: 1, rows: (body as { rows: { msg_key: string }[] }).rows.map((r) => ({ msg_key: r.msg_key, status: "committed" })) }),
  });
  const engine = new SharedSpaces(deps(f.cloud, db, {
    readThread: (id: string) => (id === "t-ready" ? [ready] : [waiting()]),
    hydrate: async (ids: string[]) => {
      order.push("hydrate");
      hydrated.push(ids);
      loaded = true;
    },
  }));
  await engine.pull();
  const report = await engine.sync(SPACE, [face({ threadId: "t-ready" }), face({ threadId: "t-wait", subject: "Wait" })]);
  assert.equal(report.committed, 2);
  assert.equal(report.again, false);
  assert.deepEqual(order, ["plan", "hydrate", "plan"]);
  assert.deepEqual(hydrated, [["t-wait"]]);
});

test("sync loads each missing thread on its own, then uploads that thread", async () => {
  const db = new SharedSpacesDb(":memory:");
  const loaded = new Set<string>();
  const hydrated: string[][] = [];
  const partial = (id: string) => msg({ id, conversationID: id, rfcMessageID: `${id}@x`, isPartial: !loaded.has(id), body: loaded.has(id) ? "Loaded." : "" });
  const f = fakeCloud({
    ...spaceRows,
    "shared_messages?select=msg_key": () => [],
    "share:plan": (body) => {
      const items = (body as { items: { msg_key: string }[] }).items;
      return { items: items.map((it) => ({ msg_key: it.msg_key, status: "upload", body: { blob_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", have: false, key: "objects/x", put: { url: "https://r2/put", headers: { "content-length": "9" } } }, attachments: [] })) };
    },
    "share:commit": (body) => ({ committed: 1, rows: (body as { rows: { msg_key: string }[] }).rows.map((r) => ({ msg_key: r.msg_key, status: "committed" })) }),
  });
  const engine = new SharedSpaces(deps(f.cloud, db, {
    readThread: (id: string) => [partial(id)],
    hydrate: async (ids: string[]) => {
      hydrated.push(ids);
      for (const id of ids) loaded.add(id);
    },
  }));
  await engine.pull();
  const report = await engine.sync(SPACE, [face({ threadId: "t-a" }), face({ threadId: "t-b", subject: "B" })]);
  assert.equal(report.committed, 2);
  assert.deepEqual(hydrated, [["t-a"], ["t-b"]]);
});

test("sync tries a message the old 90-day cap refused", async () => {
  const db = new SharedSpacesDb(":memory:");
  const bodyKey = sha("caf123@mail.gmail.com");
  const f = fakeCloud({
    ...spaceRows,
    "shared_messages?select=msg_key": () => [],
    "share:plan": (body) => {
      const items = (body as { items: { msg_key: string }[] }).items;
      return { items: items.map((it) => ({ msg_key: it.msg_key, status: "upload", body: { blob_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", have: false, key: "objects/x", put: { url: "https://r2/put", headers: { "content-length": "9" } } }, attachments: [] })) };
    },
    "share:commit": (body) => ({ committed: 1, rows: (body as { rows: { msg_key: string }[] }).rows.map((r) => ({ msg_key: r.msg_key, status: "committed" })) }),
  });
  const engine = new SharedSpaces(deps(f.cloud, db));
  await engine.pull();
  db.setShareState(SPACE, [{ msgKey: bodyKey, threadId: "t1", status: "refused", reason: "window", updatedAt: NOW }]);
  const report = await engine.sync(SPACE, [face()]);
  assert.equal(report.committed, 1);
  assert.equal(report.again, false);
});

test("sync retries a body Gmail did not load, and leaves a hard refusal alone", async () => {
  const db = new SharedSpacesDb(":memory:");
  let hydrates = 0;
  const f = fakeCloud({ ...spaceRows, "shared_messages?select=msg_key": () => [] });
  const engine = new SharedSpaces(deps(f.cloud, db, {
    readThread: () => [msg({ isPartial: true, body: "" })],
    hydrate: async () => {
      hydrates += 1;
    },
  }));
  await engine.pull();
  const first = await engine.sync(SPACE, [face()]);
  assert.equal(first.committed, 0);
  assert.equal(first.refused.not_loaded, 1);
  assert.equal(first.again, true);
  const second = await engine.sync(SPACE, [face()]);
  assert.equal(hydrates, 2);
  assert.equal(second.again, true);
  const draftDb = new SharedSpacesDb(":memory:");
  const draft = new SharedSpaces(deps(f.cloud, draftDb, { readThread: () => [msg({ isDraft: true })] }));
  await draft.pull();
  const refused = await draft.sync(SPACE, [face()]);
  assert.equal(refused.refused.draft, 1);
  assert.equal(refused.again, false);
});

test("sync: a message someone else already shared moves no bytes (source only)", async () => {
  const db = new SharedSpacesDb(":memory:");
  const key = sha("caf123@mail.gmail.com");
  let uploaded = 0;
  const f = fakeCloud({
    ...spaceRows,
    "shared_messages?select=msg_key": () => [{ msg_key: key }],
    "share:plan": () => ({ items: [{ msg_key: key, status: "have" }] }),
    "share:commit": () => ({ committed: 1, rows: [{ msg_key: key, status: "committed" }] }),
  });
  const engine = new SharedSpaces(deps(f.cloud, db, { readThread: () => [msg()], upload: async () => ((uploaded += 1), true), attachmentBytes: async () => { throw new Error("must not download"); } }));
  await engine.pull();
  const report = await engine.sync(SPACE, [face()]);
  assert.equal(report.have, 1);
  assert.equal(uploaded, 0);
});

test("sync: contribute off shares nothing; not a member refuses", async () => {
  const db = new SharedSpacesDb(":memory:");
  const f = fakeCloud({ ...spaceRows, "shared_space_members": () => [{ space_id: SPACE, user_id: ME, status: "active", contribute: false }] });
  const engine = new SharedSpaces(deps(f.cloud, db));
  await engine.pull();
  const r = await engine.sync(SPACE, [face()]);
  assert.equal(r.committed, 0);
  assert.equal(f.calls.some((c) => c.path === "plan"), false);
  assert.equal((await new SharedSpaces(deps(fakeCloud({}).cloud, new SharedSpacesDb(":memory:"))).sync(SPACE, [face()])).error, "not a member");
});

test("read: verifies the SHA-256, unpacks, caches; archived passes its reason", async () => {
  const db = new SharedSpacesDb(":memory:");
  const packed = packBody({ v: 1, text: "hi" });
  const BLOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  let downloads = 0;
  const f = fakeCloud({ "share:read": () => ({ blobs: [{ blob_id: BLOB, status: "ok", url: "https://r2/get", enc: "gzip", sha256: packed.sha256 }] }) });
  const engine = new SharedSpaces(deps(f.cloud, db, { download: async () => ((downloads += 1), packed.bytes) }));
  const r = await engine.readBody(SPACE, BLOB);
  assert.ok(r.ok && r.body?.text === "hi");
  await engine.readBody(SPACE, BLOB);
  assert.equal(downloads, 1, "second read comes from the cache");
  const tampered = new SharedSpaces(deps(fakeCloud({ "share:read": () => ({ blobs: [{ blob_id: BLOB, status: "ok", url: "u", enc: "gzip", sha256: "0".repeat(64) }] }) }).cloud, new SharedSpacesDb(":memory:"), { download: async () => packed.bytes }));
  assert.equal((await tampered.readBody(SPACE, BLOB)).ok, false);
  const archived = new SharedSpaces(deps(fakeCloud({ "share:read": () => ({ blobs: [{ blob_id: BLOB, status: "archived", reason: "storage" }] }) }).cloud, new SharedSpacesDb(":memory:")));
  const a = await archived.readBody(SPACE, BLOB);
  assert.ok(a.ok && a.archived === "storage");
});

test("shared-spaces db: body cache stays under its byte budget; dropSpace clears everything", () => {
  const db = new SharedSpacesDb(":memory:");
  db.putBody("b1", { text: "x".repeat(100) }, 1, 250);
  db.putBody("b2", { text: "y".repeat(100) }, 2, 250);
  db.putBody("b3", { text: "z".repeat(100) }, 3, 250);
  assert.equal(db.body("b1", 4), null);
  assert.ok(db.body("b3", 5));
  db.put(SPACE, "space", [{ id: SPACE, row: { id: SPACE } }]);
  db.put(SPACE, "blob", [{ id: "b3", row: {} }]);
  db.setShareState(SPACE, [{ msgKey: "k", threadId: "t", status: "committed", reason: "rule", updatedAt: 1 }]);
  db.dropSpace(SPACE);
  assert.deepEqual(db.spaceIds(), []);
  assert.equal(db.body("b3", 6), null);
  assert.equal(db.shareState(SPACE, ["k"]).size, 0);
});

test("sync report: root key per thread and Space-wide thread exclusions, even with contribute off", async () => {
  const db = new SharedSpacesDb(":memory:");
  const older = msg({ id: "m0", rfcMessageID: "first@x", sentAt: "2026-12-07T10:00:00Z" });
  const rootKey = sha("first@x");
  const f = fakeCloud({
    ...spaceRows,
    "shared_space_members": () => [{ space_id: SPACE, user_id: ME, email: "ryan@spotparking.com", role: "owner", status: "active", contribute: false }],
    "shared_overrides": () => [{ space_id: SPACE, key_type: "thread", key: rootKey, mode: "excluded", set_by: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }],
  });
  const engine = new SharedSpaces(deps(f.cloud, db, { readThread: () => [msg(), older] }));
  await engine.pull();
  const r = await engine.sync(SPACE, [face()]);
  assert.equal(r.roots.t1, rootKey);
  assert.deepEqual(r.excluded, ["t1"]);
  assert.equal(r.committed, 0);
  assert.equal(f.calls.some((c) => c.path === "plan"), false);
});

test("threadPlan: oldest first, root = oldest key, hard refusals kept even for hand-picked messages", async () => {
  const db = new SharedSpacesDb(":memory:");
  const f = fakeCloud({ ...spaceRows });
  const engine = new SharedSpaces(
    deps(f.cloud, db, {
      readThread: () => [
        msg(),
        msg({ id: "m0", rfcMessageID: "first@x", sentAt: "2026-12-07T10:00:00Z", from: "ashley@evolutionpgs.com", fromName: "Ashley Moore", body: "Signed copy\n\nattached." }),
        msg({ id: "m9", rfcMessageID: "internal@x", sentAt: "2026-12-09T10:00:00Z", from: "ryan@spotparking.com", recipientEmails: ["tanner@spotparking.com"] }),
      ],
    }),
  );
  await engine.pull();
  const plan = engine.threadPlan(SPACE, "t1", "Signed portal fee schedule")!;
  assert.equal(plan.rootKey, sha("first@x"));
  assert.deepEqual(plan.messages.map((m) => m.key), [sha("first@x"), sha("caf123@mail.gmail.com"), sha("internal@x")]);
  assert.equal(plan.messages[0].fromName, "Ashley Moore");
  assert.equal(plan.messages[0].snippet, "Signed copy attached.");
  assert.equal(plan.messages[0].refusal, null);
  assert.equal(plan.messages[1].refusal, null);
  assert.notEqual(plan.messages[2].refusal, null);
  assert.equal(new SharedSpaces(deps(fakeCloud({}).cloud, new SharedSpacesDb(":memory:"))).threadPlan(SPACE, "t1", "x"), null);
});
