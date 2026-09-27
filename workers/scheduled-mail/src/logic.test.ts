import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPatch,
  applyReviewerAction,
  classifyReply,
  confirmPage,
  FORBIDDEN_BODY_KEYS,
  handleReviewLink,
  isUnanimous,
  KV_PREFIX,
  mergeThreadSignals,
  mintActionLinks,
  nextAllowedSend,
  parseScheduleBody,
  plainTextsFromGmailThread,
  processDue,
  publicSchedule,
  route,
  signToken,
  storedRecordHasContent,
  verifyToken,
  withinSendingHours,
  type Kv,
  type ScheduleRecord,
  type WorkerCtx,
} from "./logic.ts";

const NOW = Date.parse("2026-09-27T18:00:00.000Z");
const SECRET = "test-review-secret";

class MemoryKv implements Kv {
  readonly map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key) ?? null;
  }
  async put(key: string, value: string) {
    this.map.set(key, value);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
  async list() {
    return {
      keys: [...this.map.keys()].map((name) => ({ name })),
      list_complete: true,
    };
  }
}

function reviewRecord(patch: Partial<ScheduleRecord> = {}): ScheduleRecord {
  return {
    draftId: "draft-1",
    sendAt: NOW + 60 * 60 * 1000,
    refreshToken: "refresh-secret",
    attempts: 0,
    kind: "review",
    state: "scheduled",
    reviewerEmails: ["a@firm.test", "b@firm.test"],
    sendEarlyVotes: [],
    version: 1,
    senderEmail: "ryan@z8l.app",
    previewThreadIds: ["thread-1"],
    ...patch,
  };
}

function makeCtx(kv: MemoryKv, hooks?: Partial<WorkerCtx["gmail"]> & { now?: number }): WorkerCtx & { sent: string[]; threads: Map<string, { from: string; text: string }[]> } {
  const sent: string[] = [];
  const threads = new Map<string, { from: string; text: string }[]>();
  const ctx: WorkerCtx = {
    kv,
    now: () => hooks?.now ?? NOW,
    ingestKey: "ingest",
    linkSecret: SECRET,
    gmail: {
      refresh: async () => "access",
      sendDraft: async (_access, draftId) => {
        sent.push(draftId);
        return { ok: true, status: 200 };
      },
      readThread: async (_access, threadId) => threads.get(threadId) ?? [],
      notify: async () => undefined,
      ...hooks,
    },
  };
  return Object.assign(ctx, { sent, threads });
}

test("send later rows schedule without review fields and reject message content", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const ok = await route(
    new Request("https://worker.test/schedule", {
      method: "POST",
      headers: { Authorization: "Bearer ingest", "Content-Type": "application/json" },
      body: JSON.stringify({
        draftId: "d1",
        sendAt: new Date(NOW + 3600_000).toISOString(),
        refreshToken: "refresh-secret",
      }),
    }),
    ctx,
  );
  assert.equal(ok.status, 201);
  const created = (await ok.json()) as { id: string };
  const stored = JSON.parse(kv.map.get(`${KV_PREFIX}${created.id}`) ?? "{}") as ScheduleRecord;
  assert.equal(stored.draftId, "d1");
  assert.equal(stored.kind, "send_later");
  assert.equal(storedRecordHasContent(stored), false);
  assert.equal("refreshToken" in publicSchedule(stored), false);

  const rejected = parseScheduleBody(
    { draftId: "d1", sendAt: NOW + 1000, refreshToken: "r", subject: "Q3", body: "hello" },
    NOW,
  );
  assert.equal(rejected.ok, false);
  assert.ok(FORBIDDEN_BODY_KEYS.has("subject"));
});

test("review schedule stores ids and flags only", () => {
  const parsed = parseScheduleBody(
    {
      draftId: "d1",
      sendAt: NOW + 1000,
      refreshToken: "r",
      kind: "review",
      reviewerEmails: ["A@Firm.test", "b@firm.test"],
      senderEmail: "ryan@z8l.app",
      version: 1,
      label: "Q3 pricing update",
      quietHours: { enabled: false, days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00", timeZone: "UTC" },
    },
    NOW,
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.record.reviewerEmails, ["a@firm.test", "b@firm.test"]);
  assert.equal(parsed.label, "Q3 pricing update");
  assert.equal(JSON.stringify(parsed.record).includes("Q3"), false);
  assert.equal(storedRecordHasContent(parsed.record), false);
});

test("cron skips held rows and still sends a due send-later row", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  kv.map.set(`${KV_PREFIX}held`, JSON.stringify(reviewRecord({ sendAt: NOW - 1000, state: "on_hold" })));
  kv.map.set(
    `${KV_PREFIX}later`,
    JSON.stringify({ draftId: "later-draft", sendAt: NOW - 1000, refreshToken: "r", attempts: 0 }),
  );
  await processDue(ctx);
  assert.deepEqual(ctx.sent, ["later-draft"]);
  assert.equal(kv.map.has(`${KV_PREFIX}held`), true);
  assert.equal(kv.map.has(`${KV_PREFIX}later`), false);
});

test("a hold reply skips the send when the timer is due", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  kv.map.set(`${KV_PREFIX}rev`, JSON.stringify(reviewRecord({ sendAt: NOW - 1000 })));
  ctx.threads.set("thread-1", [{ from: "Ada <a@firm.test>", text: "Hold\nplease wait" }]);
  await processDue(ctx);
  assert.deepEqual(ctx.sent, []);
  const stored = JSON.parse(kv.map.get(`${KV_PREFIX}rev`) ?? "{}") as ScheduleRecord;
  assert.equal(stored.state, "on_hold");
});

test("unanimous send-early votes send immediately and a hold blocks them", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const record = reviewRecord();
  const first = applyReviewerAction(record, "send_early", "a@firm.test", 1, NOW);
  assert.equal(first.sendNow, false);
  assert.equal(isUnanimous(first.record), false);
  const second = applyReviewerAction(first.record, "send_early", "b@firm.test", 1, NOW);
  assert.equal(second.sendNow, true);

  kv.map.set(`${KV_PREFIX}go`, JSON.stringify(first.record));
  const links = await mintActionLinks(SECRET, "go", first.record, "Q3 pricing update", NOW);
  const token = links.find((link) => link.email === "b@firm.test")?.sendEarly;
  assert.ok(token);
  const posted = await handleReviewLink(new Request("https://worker.test/r/x", { method: "POST" }), ctx, token!);
  assert.equal(posted.status, 200);
  assert.match(await posted.text(), /Sent|went out/);
  assert.deepEqual(ctx.sent, ["draft-1"]);
  assert.equal(kv.map.has(`${KV_PREFIX}go`), false);

  const held = applyReviewerAction(
    { ...first.record, state: "on_hold", sendEarlyVotes: ["a@firm.test", "b@firm.test"] },
    "send_early",
    "b@firm.test",
    1,
    NOW,
  );
  assert.equal(held.sendNow, false);
  assert.equal(held.record.state, "on_hold");
});

test("a new version clears votes", () => {
  const record = reviewRecord({ sendEarlyVotes: ["a@firm.test", "b@firm.test"] });
  const patched = applyPatch(record, { version: 2 }, NOW);
  assert.deepEqual(patched.record.sendEarlyVotes, []);
  assert.equal(patched.record.version, 2);
  assert.equal(patched.sendNow, false);
});

test("tokens sign, expire, and GET does not vote", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const record = reviewRecord();
  kv.map.set(`${KV_PREFIX}go`, JSON.stringify(record));
  const links = await mintActionLinks(SECRET, "go", record, "Q3 pricing update", NOW);
  const token = links[0]!.sendEarly;
  const verified = await verifyToken(SECRET, token, NOW);
  assert.equal(verified.ok, true);
  if (verified.ok) assert.equal(verified.payload.exp >= record.sendAt!, true);

  const expired = await signToken(SECRET, {
    id: "go",
    email: "a@firm.test",
    action: "send_early",
    version: 1,
    exp: NOW - 1000,
    jti: "old",
    label: "Q3 pricing update",
  });
  const stale = await verifyToken(SECRET, expired, NOW);
  assert.equal(stale.ok, false);

  const before = kv.map.get(`${KV_PREFIX}go`);
  const get = await handleReviewLink(new Request("https://worker.test/r/x", { method: "GET" }), ctx, token);
  assert.equal(get.status, 200);
  const page = await get.text();
  assert.match(page, /Send early: Q3 pricing update/);
  assert.match(page, /does not vote/);
  assert.equal(kv.map.get(`${KV_PREFIX}go`), before);
  assert.equal(ctx.sent.length, 0);

  const post = await handleReviewLink(new Request("https://worker.test/r/x", { method: "POST" }), ctx, token);
  assert.equal(post.status, 200);
  const after = JSON.parse(kv.map.get(`${KV_PREFIX}go`) ?? "{}") as ScheduleRecord;
  assert.deepEqual(after.sendEarlyVotes, ["a@firm.test"]);
  const again = await handleReviewLink(new Request("https://worker.test/r/x", { method: "POST" }), ctx, token);
  assert.match(await again.text(), /Already recorded/);
  const still = JSON.parse(kv.map.get(`${KV_PREFIX}go`) ?? "{}") as ScheduleRecord;
  assert.deepEqual(still.sendEarlyVotes, ["a@firm.test"]);
});

test("reply first lines and gmail thread text", () => {
  assert.equal(classifyReply("Hold\n"), "hold");
  assert.equal(classifyReply("  send early"), "send_early");
  assert.equal(classifyReply("SEND"), "send_early");
  assert.equal(classifyReply("Please change the price"), "concern");
  const encoded = btoa("send early").replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const texts = plainTextsFromGmailThread({
    messages: [
      {
        payload: {
          mimeType: "text/plain",
          headers: [{ name: "From", value: "Bo <b@firm.test>" }],
          body: { data: encoded },
        },
      },
    ],
  });
  const merged = mergeThreadSignals(reviewRecord(), texts, NOW);
  assert.deepEqual(merged.record.sendEarlyVotes, ["b@firm.test"]);
});

test("quiet hours move a unanimous vote instead of sending", () => {
  const quiet = {
    enabled: true,
    days: [1, 2, 3, 4, 5],
    start: "08:00",
    end: "18:00",
    timeZone: "UTC",
  };
  const sundayNight = Date.parse("2026-09-27T23:20:00.000Z");
  assert.equal(withinSendingHours(new Date(sundayNight), quiet), false);
  const moved = nextAllowedSend(new Date(sundayNight), quiet);
  assert.equal(moved.toISOString(), "2026-09-28T08:00:00.000Z");
  const record = reviewRecord({
    quietHours: quiet,
    sendEarlyVotes: ["a@firm.test"],
  });
  const done = applyReviewerAction(record, "send_early", "b@firm.test", 1, sundayNight);
  assert.equal(done.sendNow, false);
  assert.equal(done.deferredQuiet, true);
  assert.equal(done.record.sendAt, moved.getTime());
});

test("confirm page is one frame and does not auto-submit", () => {
  const html = confirmPage({
    title: "Send early: Q3 pricing update",
    detail: "Confirm",
    actionLabel: "Confirm",
    tokenPath: "/r/abc",
    note: "Opening this page does not vote.",
  });
  assert.match(html, /method="post"/);
  assert.equal(html.includes("card"), false);
  assert.equal((html.match(/<main>/g) ?? []).length, 1);
});
