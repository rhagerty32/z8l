import assert from "node:assert/strict";
import test from "node:test";
import { GmailHistoryTooLargeError, GmailAPIError, type GmailThread } from "./gmailApi.js";
import { LocalSearchPump, TokenBucket, type PumpGmail, type PumpIn, type PumpOut } from "./localSearchPump.js";

function fakeClock() {
  let t = 1_000_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
      await Promise.resolve();
    },
    advance: (ms: number) => {
      t += ms;
    },
  };
}

type Calls = { pages: { query?: string; pageToken?: string }[]; threads: string[]; attachments: string[]; history: number; profile: number };

function fakeGmail(pages: Record<string, { ids: string[]; next?: string }>, overrides: Partial<PumpGmail> = {}) {
  const calls: Calls = { pages: [], threads: [], attachments: [], history: 0, profile: 0 };
  const gmail: PumpGmail = {
    async messageThreadPage(args) {
      calls.pages.push({ query: args.query, pageToken: args.pageToken });
      const page = pages[`${args.query}|${args.pageToken ?? ""}`] ?? { ids: [] };
      return { ids: page.ids, nextPageToken: page.next };
    },
    async threadIfExists(id) {
      calls.threads.push(id);
      return id.startsWith("gone") ? null : ({ id, messages: [] } as GmailThread);
    },
    async history() {
      calls.history++;
      return { records: [], historyId: "200" };
    },
    async profile() {
      calls.profile++;
      return { historyId: "100" };
    },
    async attachment(_m, id) {
      calls.attachments.push(id);
      return { data: "aGk" };
    },
    async listUserLabels() {
      return [{ id: "Label_1", name: "Clients" }];
    },
    ...overrides,
  };
  return { gmail, calls };
}

/** Plays the search process: answers backfill pages with every id as missing. */
function harness(pages: Record<string, { ids: string[]; next?: string }>, overrides: Partial<PumpGmail> = {}, knownSha?: (m: string, p: string) => string | null) {
  const clock = fakeClock();
  const { gmail, calls } = fakeGmail(pages, overrides);
  const posted: PumpOut[] = [];
  let pump: LocalSearchPump;
  // eslint-disable-next-line prefer-const
  pump = new LocalSearchPump({
    gmail: async () => gmail,
    post: (msg) => {
      posted.push(msg);
      if (msg.type === "backfill-page") queueMicrotask(() => pump.onWorkerMessage({ type: "need-threads", gmailThreadIds: msg.ids, forPage: true } as PumpIn));
    },
    knownSha,
    now: clock.now,
    sleep: clock.sleep,
  });
  return { pump, posted, calls, clock };
}

async function until(check: () => boolean, rounds = 20_000): Promise<void> {
  for (let i = 0; i < rounds && !check(); i++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(check(), "condition never became true");
}

test("backfill runs the recent 90 days first, then older mail, newest first, and records progress", async () => {
  const h = harness({
    "newer_than:90d in:anywhere|": { ids: ["r1", "r2"], next: "p2" },
    "newer_than:90d in:anywhere|p2": { ids: ["r3"] },
    "older_than:90d in:anywhere|": { ids: ["o1", "gone1"] },
  });
  h.pump.start({});
  await until(() => h.posted.some((m) => m.type === "set-state" && m.values.backfill_phase === "done"));
  h.pump.stop();
  assert.deepEqual(h.calls.threads, ["r1", "r2", "r3", "o1", "gone1"]);
  assert.deepEqual(h.calls.pages.map((p) => p.query), ["newer_than:90d in:anywhere", "newer_than:90d in:anywhere", "older_than:90d in:anywhere"]);
  const states = h.posted.filter((m): m is Extract<PumpOut, { type: "set-state" }> => m.type === "set-state").map((m) => m.values);
  assert.equal(states[0]!.history_id, "100", "the index's own history cursor starts with backfill");
  assert.ok(states.some((s) => s.backfill_page_token === "p2"));
  assert.ok(states.some((s) => s.recent_pass_complete === "1" && s.backfill_phase === "older"));
  assert.ok(h.posted.some((m) => m.type === "thread-gone" && m.gmailThreadIds[0] === "gone1"));
});

test("a restart resumes from the saved page token; a stale token restarts the pass", async () => {
  const h = harness({ "newer_than:90d in:anywhere|p7": { ids: ["x"] } });
  h.pump.start({ backfill_phase: "recent90", backfill_page_token: "p7", backfill_started_at: "1" });
  await until(() => h.calls.threads.includes("x"));
  h.pump.stop();
  assert.equal(h.calls.pages.find((page) => page.pageToken === "p7")?.pageToken, "p7");

  const stale = harness({}, {
    async messageThreadPage(args) {
      if (args.pageToken === "old") throw new GmailAPIError(400, "Invalid pageToken");
      return { ids: [] };
    },
  });
  stale.pump.start({ backfill_phase: "recent90", backfill_page_token: "old", backfill_started_at: "1" });
  await until(() => stale.posted.some((m) => m.type === "set-state" && m.values.backfill_page_token === ""));
  stale.pump.stop();
});

test("backfill spends at most ~40 units/s (10 on battery)", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `t${i}`);
  const h = harness({ "newer_than:90d in:anywhere|": { ids } });
  const t0 = h.clock.now();
  h.pump.start({ backfill_started_at: "1", threads_goal: "1000" });
  await until(() => h.calls.threads.length === 30);
  const seconds = (h.clock.now() - t0) / 1000;
  const rate = h.pump.unitsSpent / seconds;
  h.pump.stop();
  assert.ok(rate <= 42, `rate ${rate.toFixed(1)} units/s`);
  assert.ok(rate >= 30, `rate ${rate.toFixed(1)} units/s`);

  const slow = harness({ "newer_than:90d in:anywhere|": { ids: ids.slice(0, 10) } });
  slow.pump.setPower("slow");
  const s0 = slow.clock.now();
  slow.pump.start({ backfill_started_at: "1", threads_goal: "1000" });
  await until(() => slow.calls.threads.length === 10);
  const slowRate = slow.pump.unitsSpent / ((slow.clock.now() - s0) / 1000);
  slow.pump.stop();
  // Allows the bucket's one-time starting burst on a short run.
  assert.ok(slowRate <= 12, `battery rate ${slowRate.toFixed(1)} units/s`);
});

test("paused (hot Mac / suspend): backfill waits, new-mail threads still index", async () => {
  const h = harness({ "newer_than:90d in:anywhere|": { ids: ["b1"] } });
  h.pump.setPower("paused");
  h.pump.start({ backfill_started_at: "1" });
  h.pump.onWorkerMessage({ type: "need-threads", gmailThreadIds: ["new1"], urgent: true });
  await until(() => h.calls.threads.includes("new1"));
  for (let i = 0; i < 200; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.calls.threads, ["new1"]);
  assert.equal(h.calls.pages.length, 0);
  h.pump.stop();
});

test("history too large or expired runs a full in:anywhere reconcile", async () => {
  const h = harness(
    { "in:anywhere|": { ids: ["a", "b"], next: "n" }, "in:anywhere|n": { ids: ["c"] } },
    { async history() { throw new GmailHistoryTooLargeError(); } },
  );
  h.pump.start({ backfill_phase: "done", history_id: "50" });
  await h.pump.pollHistory();
  h.pump.stop();
  const rec = h.posted.find((m) => m.type === "reconcile-ids");
  assert.deepEqual(rec, { type: "reconcile-ids", liveThreadIds: ["a", "b", "c"], complete: true });
  assert.ok(h.posted.some((m) => m.type === "set-state" && m.values.history_id === "100"));
  assert.ok(h.posted.some((m) => m.type === "labels"));
});

test("history polls forward the records and advance the cursor", async () => {
  const h = harness({});
  h.pump.start({ backfill_phase: "done", history_id: "50", last_reconcile_at: String(Date.now()) });
  await h.pump.pollHistory();
  h.pump.stop();
  assert.deepEqual(h.posted.find((m) => m.type === "history"), { type: "history", records: [], historyId: "200" });
});

test("attachments: a hash already in mail.sqlite skips the download; otherwise fetch once", async () => {
  const h = harness({}, {}, (m, p) => (m === "m1" && p === "1" ? "abc" : null));
  h.pump.start({ backfill_phase: "done" });
  h.pump.onWorkerMessage({
    type: "need-attachments",
    items: [
      { gmailMessageId: "m1", attachmentId: "a1", partId: "1", filename: "x.pdf", mimeType: "application/pdf", size: 10 },
      { gmailMessageId: "m2", attachmentId: "a2", partId: "1", filename: "y.pdf", mimeType: "application/pdf", size: 10 },
    ],
  });
  await until(() => h.posted.some((m) => m.type === "index-attachment"));
  h.pump.stop();
  assert.deepEqual(h.calls.attachments, ["a2"]);
  assert.ok(h.posted.some((m) => m.type === "attachment-known-sha" && m.sha256 === "abc"));
});

test("a Gmail quota error backs the pump off instead of hammering", async () => {
  let fail = true;
  const h = harness({}, {
    async threadIfExists(id) {
      if (fail) {
        fail = false;
        throw new GmailAPIError(429, "Rate Limit Exceeded", { reason: "rateLimitExceeded" });
      }
      return { id, messages: [] } as GmailThread;
    },
  });
  h.pump.start({ backfill_phase: "done" });
  const t0 = h.clock.now();
  h.pump.onWorkerMessage({ type: "need-threads", gmailThreadIds: ["q1"], urgent: true });
  await until(() => h.posted.some((m) => m.type === "index-threads"));
  h.pump.stop();
  assert.ok(h.clock.now() - t0 >= 60_000);
});

test("with a local mailbox, backfill indexes those threads and the goal is the on-device count", async () => {
  const clock = fakeClock();
  const posted: PumpOut[] = [];
  const loaded: string[][] = [];
  let pump: LocalSearchPump;
  // eslint-disable-next-line prefer-const
  pump = new LocalSearchPump({
    gmail: async () => fakeGmail({}).gmail,
    post: (msg) => {
      posted.push(msg);
      if (msg.type === "backfill-page") queueMicrotask(() => pump.onWorkerMessage({ type: "need-threads", gmailThreadIds: msg.ids, forPage: true }));
    },
    localCorpus: () => ({ total: 3, ids: ["a", "b"] }),
    loadStored: (ids) => {
      loaded.push(ids);
      return ids.map((id) => ({
        gmailThreadId: id,
        conversationId: `c-${id}`,
        subject: id,
        labelIds: ["INBOX"],
        messages: [],
      }));
    },
    now: clock.now,
    sleep: clock.sleep,
  });
  pump.start({});
  await until(() => posted.some((m) => m.type === "set-state" && m.values.backfill_phase === "done"));
  pump.stop();
  assert.deepEqual(loaded, [["a"], ["b"]]);
  assert.ok(posted.some((m) => m.type === "index-stored" && m.threads[0]?.gmailThreadId === "a"));
  assert.ok(posted.some((m) => m.type === "set-state" && m.values.threads_goal === "3"));
  assert.ok(posted.some((m) => m.type === "reconcile-ids" && m.liveThreadIds.join() === "a,b"));
  assert.equal(posted.filter((m) => m.type === "index-threads").length, 0);
});

test("a stale state echo does not rewind the local cursor", async () => {
  const clock = fakeClock();
  const posted: PumpOut[] = [];
  const pages: string[][] = [];
  let pump: LocalSearchPump;
  const ids = Array.from({ length: 41 }, (_, i) => `t${String(i).padStart(2, "0")}`);
  // eslint-disable-next-line prefer-const
  pump = new LocalSearchPump({
    gmail: async () => fakeGmail({}).gmail,
    post: (msg) => {
      posted.push(msg);
      if (msg.type === "backfill-page") {
        pages.push(msg.ids);
        queueMicrotask(() => pump.onWorkerMessage({ type: "need-threads", gmailThreadIds: [], forPage: true }));
      }
      if (msg.type === "set-state" && msg.values.backfill_page_token) {
        queueMicrotask(() => pump.onWorkerMessage({ type: "state", values: { backfill_page_token: "" } }));
      }
    },
    localCorpus: () => ({ total: ids.length, ids }),
    loadStored: () => [],
    now: clock.now,
    sleep: clock.sleep,
  });
  pump.start({ backfill_started_at: "1" });
  await until(() => posted.some((m) => m.type === "set-state" && m.values.backfill_phase === "done"));
  pump.stop();
  assert.deepEqual(pages.map((page) => page[0]), ["t00", "t40"]);
});

test("a few new threads after the pass do not restart the sidebar bar", () => {
  const posted: PumpOut[] = [];
  const pump = new LocalSearchPump({
    gmail: async () => fakeGmail({}).gmail,
    post: (msg) => posted.push(msg),
    localCorpus: () => ({ total: 11, ids: ["a", "b"] }),
    now: () => 1,
    sleep: async () => {},
  });
  pump.start({ backfill_phase: "done", backfill_started_at: "1", threads_goal: "10" });
  pump.stop();
  posted.length = 0;
  pump.noteLocalCount(11);
  assert.ok(posted.some((m) => m.type === "set-state" && m.values.threads_goal === "11" && m.values.backfill_phase == null));
  assert.ok(posted.some((m) => m.type === "reconcile-ids"));
  assert.equal(posted.some((m) => m.type === "set-state" && m.values.backfill_phase === "recent90"), false);
});

test("a large batch after the pass starts the bar again", () => {
  const posted: PumpOut[] = [];
  const pump = new LocalSearchPump({
    gmail: async () => fakeGmail({}).gmail,
    post: (msg) => posted.push(msg),
    localCorpus: () => ({ total: 200, ids: ["a"] }),
    now: () => 1,
    sleep: async () => {},
  });
  pump.start({ backfill_phase: "done", backfill_started_at: "1", threads_goal: "10" });
  pump.stop();
  posted.length = 0;
  pump.noteLocalCount(200);
  assert.ok(posted.some((m) => m.type === "set-state" && m.values.backfill_phase === "recent90" && m.values.threads_goal === "200"));
});

test("the on-device count updates the goal while a pass is still running", () => {
  const posted: PumpOut[] = [];
  const pump = new LocalSearchPump({
    gmail: async () => fakeGmail({}).gmail,
    post: (msg) => posted.push(msg),
    localCorpus: () => ({ total: 2, ids: ["a"] }),
    now: () => 1,
    sleep: async () => {},
  });
  pump.start({ backfill_phase: "recent90", backfill_started_at: "1", threads_goal: "2" });
  pump.stop();
  posted.length = 0;
  pump.noteLocalCount(5);
  assert.ok(posted.some((m) => m.type === "set-state" && m.values.threads_goal === "5" && m.values.backfill_phase == null));
});

test("token bucket never lets more than its rate through over time", async () => {
  const clock = fakeClock();
  const bucket = new TokenBucket(40, 120, clock.now, clock.sleep);
  const t0 = clock.now();
  for (let i = 0; i < 100; i++) await bucket.take(120);
  const rate = (100 * 120) / ((clock.now() - t0) / 1000);
  assert.ok(rate <= 41.5, `rate ${rate}`);
});
