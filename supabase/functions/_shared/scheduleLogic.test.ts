import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPatch,
  applyReviewerAction,
  classifyReply,
  confirmPage,
  FORBIDDEN_BODY_KEYS,
  handleReviewLink,
  IDEM_PREFIX,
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
} from "./scheduleLogic.ts";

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
    verifyUser: async (token) => {
      if (token !== "user") throw new Error("unauthorized");
      return { email: "ryan@z8l.app" };
    },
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
      headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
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

test("a tampered review link returns the invalid-link page", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const record = reviewRecord();
  kv.map.set(`${KV_PREFIX}go`, JSON.stringify(record));
  const links = await mintActionLinks(SECRET, "go", record, "Q3 pricing update", NOW);
  const token = links[0]!.sendEarly;
  const tampered = `${token}*`;
  const verified = await verifyToken(SECRET, tampered, NOW);
  assert.equal(verified.ok, false);
  if (!verified.ok) assert.equal(verified.error, "bad_token");

  const response = await route(new Request(`https://worker.test/r/${encodeURIComponent(tampered)}`), ctx);
  assert.equal(response.status, 400);
  const page = await response.text();
  assert.match(page, /Link unavailable/);
  assert.match(page, /This link is not valid/);
  assert.equal(kv.map.get(`${KV_PREFIX}go`), JSON.stringify(record));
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

test("the same idempotency key returns the first schedule", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const body = {
    draftId: "draft-v1",
    sendAt: new Date(NOW + 3600_000).toISOString(),
    refreshToken: "refresh-secret",
    kind: "review",
    reviewerEmails: ["a@firm.test"],
    version: 1,
    senderEmail: "ryan@z8l.app",
    idempotencyKey: "send-1:v1",
    label: "Q3 pricing update",
  };
  const first = await route(
    new Request("https://worker.test/schedule", {
      method: "POST",
      headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    ctx,
  );
  assert.equal(first.status, 201);
  const created = (await first.json()) as { id: string; draftId: string; replay: boolean };
  assert.equal(created.replay, false);
  assert.equal(created.draftId, "draft-v1");

  const retry = await route(
    new Request("https://worker.test/schedule", {
      method: "POST",
      headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, draftId: "draft-v1-retry" }),
    }),
    ctx,
  );
  assert.equal(retry.status, 200);
  const again = (await retry.json()) as { id: string; draftId: string; replay: boolean };
  assert.equal(again.replay, true);
  assert.equal(again.id, created.id);
  assert.equal(again.draftId, "draft-v1");
  const mailKeys = [...kv.map.keys()].filter((key) => key.startsWith(KV_PREFIX));
  const idemKeys = [...kv.map.keys()].filter((key) => key.startsWith(IDEM_PREFIX));
  assert.equal(mailKeys.length, 1);
  assert.equal(idemKeys.length, 1);
  const stored = JSON.parse(kv.map.get(mailKeys[0]!) ?? "{}") as ScheduleRecord;
  assert.equal(stored.draftId, "draft-v1");
  assert.equal(JSON.stringify(stored).includes("Q3"), false);

  const other = await route(
    new Request("https://worker.test/schedule", {
      method: "POST",
      headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, draftId: "draft-v2", idempotencyKey: "send-1:v2" }),
    }),
    ctx,
  );
  assert.equal(other.status, 201);
  const second = (await other.json()) as { id: string };
  assert.notEqual(second.id, created.id);
  assert.equal([...kv.map.keys()].filter((key) => key.startsWith(KV_PREFIX)).length, 2);
});

test("dropping the last reviewer keeps the same send time as send later", () => {
  const sendAt = NOW + 3600_000;
  const dropped = applyPatch(reviewRecord({ sendAt, sendEarlyVotes: ["a@firm.test"] }), { reviewerEmails: [] }, NOW);
  assert.equal(dropped.error, undefined);
  assert.equal(dropped.record.kind, "send_later");
  assert.equal(dropped.record.sendAt, sendAt);
  assert.equal(dropped.record.reviewerEmails, undefined);
  assert.equal(dropped.record.previewThreadIds, undefined);
  assert.equal(dropped.sendNow, false);
  assert.equal(dropped.record.state, "scheduled");

  const waiting = applyPatch(reviewRecord({ sendAt: null, untilApproved: true }), { reviewerEmails: [] }, NOW);
  assert.match(waiting.error ?? "", /send time/);
  assert.equal(waiting.record.kind, "review");
});

test("another Google account cannot read or change a schedule", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const created = await route(
    new Request("https://worker.test/schedule", {
      method: "POST",
      headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
      body: JSON.stringify({
        draftId: "d1",
        sendAt: new Date(NOW + 3600_000).toISOString(),
        refreshToken: "refresh-secret",
      }),
    }),
    ctx,
  );
  const { id } = (await created.json()) as { id: string };
  ctx.verifyUser = async () => ({ email: "other@firm.test" });
  const got = await route(new Request(`https://worker.test/schedule/${id}`, { headers: { Authorization: "Bearer user" } }), ctx);
  assert.equal(got.status, 404);
  const patched = await route(
    new Request(`https://worker.test/schedule/${id}`, {
      method: "PATCH",
      headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
      body: JSON.stringify({ releaseNow: true }),
    }),
    ctx,
  );
  assert.equal(patched.status, 404);
  assert.equal(ctx.sent.length, 0);
});

test("the shared ingest key is not a client credential", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const denied = await route(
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
  assert.equal(denied.status, 401);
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

test("a plain schedule carries senderEmail and an idempotency key replays", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  const body = {
    draftId: "d1",
    sendAt: new Date(NOW + 3600_000).toISOString(),
    refreshToken: "refresh-secret",
    senderEmail: "Ryan@z8l.app",
    idempotencyKey: "sched-plain-1",
  };
  const post = () =>
    route(
      new Request("https://worker.test/schedule", {
        method: "POST",
        headers: { Authorization: "Bearer user", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      ctx,
    );
  const first = await post();
  assert.equal(first.status, 201);
  const created = (await first.json()) as { id: string; replay?: boolean };
  const stored = JSON.parse(kv.map.get(`${KV_PREFIX}${created.id}`) ?? "{}") as ScheduleRecord;
  assert.equal(stored.senderEmail, "ryan@z8l.app");

  // Retry with a fresh draft id (the first ingest response was lost): the
  // same key replays the original record and names the original draft, so
  // the client can delete its duplicate draft instead of double-scheduling.
  body.draftId = "d2-duplicate";
  const retry = await post();
  assert.equal(retry.status, 200);
  const replayed = (await retry.json()) as { id: string; draftId: string; replay?: boolean };
  assert.equal(replayed.id, created.id);
  assert.equal(replayed.draftId, "d1");
  assert.equal(replayed.replay, true);
  assert.equal([...kv.map.keys()].filter((key) => key.startsWith(KV_PREFIX)).length, 1);
});

test("a 4xx from Gmail keeps a failed record and mails the sender", async () => {
  const kv = new MemoryKv();
  const notices: { to: string; subject: string }[] = [];
  const ctx = makeCtx(kv, {
    sendDraft: async () => ({ ok: false, status: 404 }),
    notify: async (_access, to, subject) => {
      notices.push({ to, subject });
    },
  });
  kv.map.set(
    `${KV_PREFIX}gone`,
    JSON.stringify({
      draftId: "deleted-draft",
      sendAt: NOW - 1000,
      refreshToken: "r",
      attempts: 0,
      kind: "send_later",
      ownerEmail: "ryan@z8l.app",
    }),
  );
  await processDue(ctx);
  const stored = JSON.parse(kv.map.get(`${KV_PREFIX}gone`) ?? "{}") as ScheduleRecord;
  assert.equal(stored.state, "failed", "record is kept, not silently deleted");
  assert.equal(stored.failure?.reason, "gmail_404");
  assert.deepEqual(notices, [{ to: "ryan@z8l.app", subject: "Scheduled email did not send" }]);

  // Cron does not retry a failed record.
  await processDue(ctx);
  assert.equal(notices.length, 1);
});

test("exhausted attempts keep a failed record and mail the sender", async () => {
  const kv = new MemoryKv();
  const notices: string[] = [];
  const ctx = makeCtx(kv, {
    sendDraft: async () => ({ ok: false, status: 500 }),
    notify: async (_access, to) => {
      notices.push(to);
    },
  });
  kv.map.set(
    `${KV_PREFIX}flaky`,
    JSON.stringify({
      draftId: "d1",
      sendAt: NOW - 1000,
      refreshToken: "r",
      attempts: 4,
      kind: "send_later",
      senderEmail: "ryan@z8l.app",
    }),
  );
  await processDue(ctx);
  const stored = JSON.parse(kv.map.get(`${KV_PREFIX}flaky`) ?? "{}") as ScheduleRecord;
  assert.equal(stored.state, "failed");
  assert.equal(stored.attempts, 5);
  assert.deepEqual(notices, ["ryan@z8l.app"]);
});

test("a corrupt schedule record is quarantined, not deleted", async () => {
  const kv = new MemoryKv();
  const ctx = makeCtx(kv);
  kv.map.set(`${KV_PREFIX}bad`, "{not json");
  kv.map.set(`${KV_PREFIX}shapeless`, JSON.stringify({ sendAt: NOW - 1000 }));
  await processDue(ctx);
  assert.equal(kv.map.has(`${KV_PREFIX}bad`), false);
  assert.equal(kv.map.get("corrupt:bad"), "{not json");
  assert.equal(kv.map.has("corrupt:shapeless"), true);
  // A second cron pass does not reprocess or lose the quarantined rows.
  await processDue(ctx);
  assert.equal(kv.map.get("corrupt:bad"), "{not json");
});

test("rescheduling a failed record clears the failure for a retry", () => {
  const failed: ScheduleRecord = {
    draftId: "d1",
    sendAt: NOW - 1000,
    refreshToken: "r",
    attempts: 5,
    kind: "send_later",
    state: "failed",
    failure: { reason: "gmail_404", at: NOW },
  };
  const applied = applyPatch(failed, { state: "scheduled", sendAt: NOW + 3600_000 }, NOW);
  assert.equal(applied.record.state, "scheduled");
  assert.equal(applied.record.failure, undefined);
  assert.equal(applied.record.attempts, 0);
});
