import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIClient, GmailAPIError } from "./gmailApi.js";
import {
  backoffDelayMs,
  batchUnits,
  DEFAULT_LIMITS,
  GMAIL_MINUTE_UNITS,
  gmailCallLabel,
  gmailUnits,
  GmailLimiter,
  INTERACTIVE_RESERVE_UNITS,
  isIdempotentGmailRequest,
  MAX_ATTEMPTS,
  Priority,
  retryAfterFromMessage,
  shouldRetry,
} from "./gmailQuota.js";
import { FakeClock, jsonResponse, tick } from "./testSupport.js";

test("a call in flight is named, and the minute percent uses 6,000 units", async () => {
  assert.equal(gmailCallLabel("users/me/threads/abc", "full"), "Fetching a full thread");
  assert.equal(gmailCallLabel("users/me/threads", null), "Listing threads");
  assert.equal(gmailCallLabel("users/me/messages/abc/attachments/xyz", null), "Fetching a file");
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = limiter.run(600, () => held, Priority.interactive, "Fetching a full thread");
  await tick();
  const snap = limiter.activity();
  assert.equal(snap.jobs.length, 1);
  assert.equal(snap.jobs[0]?.label, "Fetching a full thread");
  assert.equal(snap.jobs[0]?.state, "run");
  assert.equal(snap.units, 600);
  release();
  await pending;
  assert.equal(limiter.activity().jobs.length, 0);
});

test("unit costs match Gmail's published table, with full reads at 3x metadata", () => {
  assert.equal(gmailUnits("threads.get", "metadata"), 40);
  assert.equal(gmailUnits("threads.get", "minimal"), 40);
  assert.equal(gmailUnits("threads.get", "full"), 120);
  assert.equal(gmailUnits("messages.get", "metadata"), 20);
  assert.equal(gmailUnits("messages.get", "full"), 60);
  assert.equal(gmailUnits("threads.list"), 10);
  assert.equal(gmailUnits("messages.list"), 5);
  assert.equal(gmailUnits("history.list"), 2);
  assert.equal(gmailUnits("threads.modify"), 10);
  assert.equal(gmailUnits("messages.modify"), 5);
  assert.equal(gmailUnits("messages.send"), 100);
  assert.equal(gmailUnits("watch"), 100);
  assert.equal(gmailUnits("stop"), 50);
  assert.equal(gmailUnits("messages.attachments.get"), 20);
  assert.equal(gmailUnits("something.new"), 20, "unknown methods are charged, not free");
});

test("a batch costs the sum of its parts", () => {
  assert.equal(
    batchUnits([
      { method: "threads.get", format: "metadata" },
      { method: "threads.get", format: "metadata" },
      { method: "history.list" },
    ]),
    82,
  );
});

test("default budget uses Gmail's 6,000 units/min with burst for overlapping full-thread prefetches", () => {
  const full = gmailUnits("threads.get", "full");
  const worstMinute = DEFAULT_LIMITS.ratePerSec * 60 + DEFAULT_LIMITS.burst;
  assert.ok(worstMinute <= GMAIL_MINUTE_UNITS, `worst minute ${worstMinute}`);
  assert.ok(worstMinute >= 5_000, "sustained rate should not leave ~30% of the minute unused");
  assert.ok(DEFAULT_LIMITS.ratePerSec >= 85 && DEFAULT_LIMITS.ratePerSec <= 90);
  assert.ok(DEFAULT_LIMITS.burst >= 720 && DEFAULT_LIMITS.burst <= 960);
  assert.ok(INTERACTIVE_RESERVE_UNITS >= 240 && INTERACTIVE_RESERVE_UNITS <= 360);
  assert.ok(
    DEFAULT_LIMITS.burst >= INTERACTIVE_RESERVE_UNITS + 3 * full,
    "burst fits three overlapping 120-unit prefetches plus the interactive reserve",
  );
  assert.ok(DEFAULT_LIMITS.maxConcurrent >= 6);
  assert.ok(DEFAULT_LIMITS.burst >= full);
  assert.ok(DEFAULT_LIMITS.burst >= gmailUnits("messages.send"));
});

async function drain(clock: FakeClock, limiter: GmailLimiter, jobs: { cost: number; priority?: number }[]) {
  const order: number[] = [];
  const all = jobs.map((job, index) =>
    limiter.run(
      job.cost,
      async () => {
        order.push(index);
      },
      job.priority,
    ),
  );
  await clock.settle(Promise.all(all));
  return order;
}

test("limiter never exceeds the burst plus sustained rate in any second or minute", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const start = clock.now();
  // 300 thread reads at 40 units = 12,000 units. A full sync times three.
  await drain(clock, limiter, Array.from({ length: 300 }, () => ({ cost: 40 })));
  const elapsed = clock.now() - start;
  assert.equal(limiter.totalUnits(), 12_000);
  assert.ok(limiter.peakUnitsPerSecond() <= DEFAULT_LIMITS.burst + DEFAULT_LIMITS.ratePerSec, `1s peak ${limiter.peakUnitsPerSecond()}`);
  assert.ok(limiter.peakUnitsPerMinute() <= DEFAULT_LIMITS.burst + DEFAULT_LIMITS.ratePerSec * 60, `1m peak ${limiter.peakUnitsPerMinute()}`);
  assert.ok(limiter.peakUnitsPerMinute() < GMAIL_MINUTE_UNITS, `1m peak ${limiter.peakUnitsPerMinute()}`);
  // Background dump spends down to the reserve floor, then refills at ratePerSec.
  const dump = Math.max(0, DEFAULT_LIMITS.burst - INTERACTIVE_RESERVE_UNITS);
  const expectedMs = ((12_000 - dump) / DEFAULT_LIMITS.ratePerSec) * 1000;
  assert.ok(elapsed >= expectedMs * 0.85 && elapsed <= expectedMs * 1.25, `elapsed ${elapsed}, expected ~${Math.round(expectedMs)}`);
});

test("a send jumps ahead of queued background work", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock, maxConcurrent: 1, ratePerSec: 1000, burst: 1000, interactiveReserve: 0 });
  const order: string[] = [];
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = limiter.run(10, async () => {
    order.push("bg-run");
    await held;
  }, Priority.background);
  await tick();
  const queued = limiter.run(10, async () => {
    order.push("bg-queued");
  }, Priority.background);
  const send = limiter.run(10, async () => {
    order.push("send");
  }, Priority.send);
  await tick();
  release();
  await clock.settle(Promise.all([first, queued, send]));
  assert.deepEqual(order, ["bg-run", "send", "bg-queued"]);
});

test("a call bigger than the burst waits for a full bucket, then borrows", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock, ratePerSec: 10, burst: 20 });
  await drain(clock, limiter, [{ cost: 15 }, { cost: 50 }, { cost: 5 }]);
  assert.equal(limiter.totalUnits(), 70);
  assert.ok(limiter.peakUnitsPerMinute() <= 20 + 10 * 60);
});

test("limiter caps requests in flight", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock, maxConcurrent: 2, ratePerSec: 1000, burst: 1000 });
  let inFlight = 0;
  let maxSeen = 0;
  const jobs = Array.from({ length: 8 }, () =>
    limiter.run(
      1,
      async () => {
        inFlight += 1;
        maxSeen = Math.max(maxSeen, inFlight);
        await clock.sleep(50);
        inFlight -= 1;
      },
      Priority.interactive,
    ),
  );
  await clock.settle(Promise.all(jobs));
  assert.equal(maxSeen, 2);
});

test("background calls leave one slot free for the user", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock, maxConcurrent: 4, ratePerSec: 1000, burst: 1000 });
  let inFlight = 0;
  let maxSeen = 0;
  const jobs = Array.from({ length: 8 }, () =>
    limiter.run(1, async () => {
      inFlight += 1;
      maxSeen = Math.max(maxSeen, inFlight);
      await clock.sleep(50);
      inFlight -= 1;
    }),
  );
  await clock.settle(Promise.all(jobs));
  assert.equal(maxSeen, 3);
});

test("opening a thread during a sync burst starts at once: background keeps budget in reserve", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const t0 = clock.now();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Hold the background slots with full-thread prefetches so the bucket sits on the reserve floor.
  const sync = Array.from({ length: 5 }, (_, i) =>
    limiter.run(120, () => held, Priority.background, `prefetch ${i}`),
  );
  await tick();
  let openedAt = -1;
  const open = limiter.run(120, async () => void (openedAt = clock.now()), Priority.interactive);
  await tick();
  assert.equal(openedAt - t0, 0, `open waited ${openedAt - t0}ms`);
  release();
  await clock.settle(Promise.all([open, ...sync]));
});

test("three 120-unit background full-thread prefetches overlap and a click still starts immediately", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const t0 = clock.now();
  const started: number[] = [];
  const prefetches = Array.from({ length: 3 }, () =>
    limiter.run(
      120,
      async () => {
        started.push(clock.now());
        await clock.sleep(1_000);
      },
      Priority.background,
    ),
  );
  let clickAt = -1;
  const click = limiter.run(120, async () => void (clickAt = clock.now()), Priority.interactive);
  await clock.settle(Promise.all([...prefetches, click]));
  assert.equal(started.length, 3);
  assert.ok(
    started.every((at) => at === t0),
    `background full gets must overlap at t0, got ${started}`,
  );
  assert.equal(clickAt, t0, "interactive click must not wait behind background prefetches");
  assert.ok(limiter.peakUnitsPerMinute() < GMAIL_MINUTE_UNITS);
  assert.ok(limiter.peakUnitsPerMinute() <= DEFAULT_LIMITS.burst + DEFAULT_LIMITS.ratePerSec * 60);
});

test("promote raises a queued background hydrate onto the interactive slot", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const t0 = clock.now();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const occupying = Array.from({ length: 5 }, (_, i) =>
    limiter.run(120, () => held, Priority.background, `bg ${i}`, `bg-${i}`),
  );
  await tick();
  let warmAt = -1;
  const warm = limiter.run(
    120,
    async () => void (warmAt = clock.now()),
    Priority.background,
    "Fetching a full thread",
    "t-open",
  );
  await tick();
  assert.equal(warmAt, -1, "sixth background full get waits for a slot and the reserve floor");
  limiter.promote("t-open", Priority.interactive);
  await tick();
  assert.equal(warmAt - t0, 0, `promoted job waited ${warmAt - t0}ms`);
  release();
  await clock.settle(Promise.all([...occupying, warm]));
});

test("pauseFor holds every queued call and restarts the bucket empty", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const starts: number[] = [];
  limiter.pauseFor(10_000);
  const jobs = [40, 40, 40].map((cost) => limiter.run(cost, async () => void starts.push(clock.now())));
  const t0 = clock.now();
  await clock.settle(Promise.all(jobs));
  assert.ok(starts[0]! - t0 >= 10_000, "nothing runs during the pause");
  // After the pause the bucket is empty, so the first call waits for tokens too.
  const refillMs = (80 / DEFAULT_LIMITS.ratePerSec) * 1000;
  assert.ok(starts[2]! - starts[0]! >= refillMs * 0.9, `later calls ${starts[2]! - starts[0]!}ms apart`);
});

test("backoff doubles from 1s with under 1s of jitter, caps at 32s, and Retry-After is a floor", () => {
  const none = () => 0;
  const max = () => 0.999;
  assert.equal(backoffDelayMs(1, undefined, none), 1000);
  assert.equal(backoffDelayMs(2, undefined, none), 2000);
  assert.equal(backoffDelayMs(3, undefined, none), 4000);
  assert.equal(backoffDelayMs(5, undefined, none), 16_000);
  assert.equal(backoffDelayMs(6, undefined, none), 32_000);
  assert.equal(backoffDelayMs(9, undefined, max), 32_000);
  assert.ok(backoffDelayMs(2, undefined, max) < 3000);
  assert.ok(backoffDelayMs(1, 12_000, none) >= 12_000);
  assert.ok(backoffDelayMs(1, 12_000, max) < 13_300);
  // A server-requested wait shorter than our own backoff does not shorten it.
  assert.equal(backoffDelayMs(4, 500, none), 8000);
});

test("retry policy: 429, quota 403, and 5xx retry; permission 403, 401, 404 do not", () => {
  const rate = { message: "User-rate limit exceeded.", reason: "userRateLimitExceeded" };
  assert.equal(shouldRetry(429, { message: "Too many" }, 0), true);
  assert.equal(shouldRetry(403, rate, 0), true);
  assert.equal(shouldRetry(403, { message: "Rate Limit Exceeded", reason: "rateLimitExceeded" }, 2), true);
  assert.equal(shouldRetry(500, { message: "x" }, 0), true);
  assert.equal(shouldRetry(503, { message: "x" }, 0), true);
  assert.equal(shouldRetry(403, { message: "Insufficient Permission", reason: "insufficientPermissions" }, 0), false);
  assert.equal(shouldRetry(401, { message: "x" }, 0), false);
  assert.equal(shouldRetry(404, { message: "x" }, 0), false);
  assert.equal(shouldRetry(429, { message: "x" }, MAX_ATTEMPTS - 1), false);
  assert.equal(shouldRetry(429, { message: "x" }, 0, 31_000), false, "long waits go to the caller");
});

test("Gmail's 'Retry after <time>' message is parsed", () => {
  const now = Date.parse("2026-11-28T10:00:00.000Z");
  assert.equal(retryAfterFromMessage("User-rate limit exceeded. Retry after 2026-11-28T10:00:20.000Z", now), 20_000);
  assert.equal(retryAfterFromMessage("nothing here", now), undefined);
});

/* ---- GmailAPIClient against a stubbed fetch ---- */

function clientWith(script: (call: number, url: URL, init: RequestInit) => Response | Promise<Response>) {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const calls: { url: URL; at: number; init: RequestInit }[] = [];
  const fetchImpl = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, at: clock.now(), init });
    return script(calls.length, url, init);
  }) as typeof fetch;
  const client = new GmailAPIClient("token", { limiter, fetchImpl, random: () => 0 });
  return { clock, limiter, calls, client };
}

test("429 with Retry-After waits at least that long, then succeeds", async () => {
  const { clock, calls, client } = clientWith((call) =>
    call === 1
      ? jsonResponse({ error: { message: "Too many requests", errors: [{ reason: "rateLimitExceeded" }] } }, { status: 429, headers: { "Retry-After": "7" } })
      : jsonResponse({ emailAddress: "a@b.c", historyId: "10" }),
  );
  const profile = await clock.settle(client.profile());
  assert.equal(profile.historyId, "10");
  assert.equal(calls.length, 2);
  assert.ok(calls[1]!.at - calls[0]!.at >= 7000);
});

test("403 userRateLimitExceeded is retried with exponential backoff", async () => {
  const { clock, calls, client } = clientWith((call) =>
    call <= 3
      ? jsonResponse({ error: { message: "User-rate limit exceeded.", errors: [{ reason: "userRateLimitExceeded" }] } }, { status: 403 })
      : jsonResponse({ emailAddress: "a@b.c", historyId: "10" }),
  );
  await clock.settle(client.profile());
  assert.equal(calls.length, 4);
  const gaps = [1, 2, 3].map((i) => calls[i]!.at - calls[i - 1]!.at);
  assert.ok(gaps[0]! >= 1000 && gaps[1]! >= 2000 && gaps[2]! >= 4000, `gaps ${gaps}`);
});

test("5xx is retried, a permission 403 is not", async () => {
  const flaky = clientWith((call) => (call === 1 ? jsonResponse({ error: { message: "Backend Error" } }, { status: 503 }) : jsonResponse({ historyId: "1" })));
  await flaky.clock.settle(flaky.client.profile());
  assert.equal(flaky.calls.length, 2);

  const denied = clientWith(() =>
    jsonResponse({ error: { message: "Insufficient Permission", errors: [{ reason: "insufficientPermissions" }] } }, { status: 403 }),
  );
  await assert.rejects(denied.clock.settle(denied.client.profile()), (error: unknown) => error instanceof GmailAPIError && error.status === 403);
  assert.equal(denied.calls.length, 1);
});

test("retries stop after the attempt cap and surface a quota error", async () => {
  const { clock, calls, client } = clientWith(() =>
    jsonResponse({ error: { message: "Rate Limit Exceeded", errors: [{ reason: "rateLimitExceeded" }] } }, { status: 429 }),
  );
  await assert.rejects(clock.settle(client.profile()), (error: unknown) => error instanceof GmailAPIError && error.isQuotaExceeded);
  assert.equal(calls.length, MAX_ATTEMPTS);
});

test("a Retry-After beyond 30s is not slept inline; the caller gets retryAfterMs", async () => {
  const { clock, calls, client } = clientWith(() =>
    jsonResponse({ error: { message: "slow down" } }, { status: 429, headers: { "Retry-After": "120" } }),
  );
  await assert.rejects(
    clock.settle(client.profile()),
    (error: unknown) => error instanceof GmailAPIError && error.retryAfterMs === 120_000,
  );
  assert.equal(calls.length, 1);
});

test("one rate-limit response pauses requests made afterwards, not just the failing one", async () => {
  const { clock, calls, client } = clientWith((call) =>
    call === 1
      ? jsonResponse({ error: { message: "User-rate limit exceeded.", errors: [{ reason: "userRateLimitExceeded" }] } }, { status: 403 })
      : jsonResponse({ historyId: "1" }),
  );
  const t0 = clock.now();
  const first = client.profile();
  await tick(); // the 403 has been seen and the limiter paused
  const second = client.profile();
  await clock.settle(Promise.all([first, second]));
  const times = calls.map((call) => call.at - t0);
  assert.equal(times[0], 0);
  assert.ok(times.slice(1).every((at) => at >= 1000), `later calls wait for the pause: ${times}`);
});

test("every call is charged its method cost", async () => {
  const { clock, limiter, client } = clientWith((_call, url) => {
    if (url.pathname.endsWith("/messages")) return jsonResponse({ messages: [] });
    if (url.pathname.endsWith("/history")) return jsonResponse({ historyId: "5" });
    if (url.pathname.endsWith("/watch")) return jsonResponse({ historyId: "5", expiration: "1" });
    if (url.pathname.endsWith("/profile")) return jsonResponse({ emailAddress: "a@b.c", historyId: "5" });
    return jsonResponse({ id: "t1", messages: [{ id: "m1" }] });
  });
  await clock.settle(client.profile()); // 1
  await clock.settle(client.messageThreadPage({ labelIds: ["INBOX"] })); // 5
  await clock.settle(client.thread("t1", "metadata")); // 40
  await clock.settle(client.thread("t1", "full")); // 120
  await clock.settle(client.history("1")); // 2
  await clock.settle(client.modifyThread("t1", [], ["INBOX"])); // 10
  await clock.settle(client.watch("projects/p/topics/t")); // 100
  assert.equal(limiter.totalUnits(), 1 + 5 + 40 + 120 + 2 + 10 + 100);
});

test("thread metadata asks for the unsubscribe headers and a trimmed field list", async () => {
  const { clock, calls, client } = clientWith(() => jsonResponse({ id: "t1", messages: [{ id: "m1" }] }));
  await clock.settle(client.thread("t1", "metadata"));
  const url = calls[0]!.url;
  assert.ok(url.searchParams.getAll("metadataHeaders").includes("List-Unsubscribe"));
  assert.ok(url.searchParams.getAll("metadataHeaders").includes("List-Unsubscribe-Post"));
  assert.match(url.searchParams.get("fields") ?? "", /^id,messages\(/);
});

test("a lazy Message-ID lookup is one 20-unit metadata call asking for that one header", async () => {
  const { clock, calls, limiter, client } = clientWith(() =>
    jsonResponse({ id: "m1", payload: { headers: [{ name: "Message-Id", value: "<abc@mail.gmail.com>" }] } }),
  );
  const id = await clock.settle(client.rfcMessageID("m1"));
  assert.equal(id, "<abc@mail.gmail.com>");
  assert.equal(limiter.totalUnits(), 20);
  assert.equal(calls.length, 1);
  const url = calls[0]!.url;
  assert.equal(url.pathname, "/gmail/v1/users/me/messages/m1");
  assert.equal(url.searchParams.get("format"), "metadata");
  assert.deepEqual(url.searchParams.getAll("metadataHeaders"), ["Message-ID"]);
  assert.equal(url.searchParams.get("fields"), "id,payload/headers");
});

test("batchModify is one flat 50-unit call for up to 1,000 ids and refuses more", async () => {
  const { clock, calls, limiter, client } = clientWith(() => new Response(null, { status: 204 }));
  const ids = Array.from({ length: 1000 }, (_, i) => `m${i}`);
  await clock.settle(client.batchModifyMessages(ids, [], ["INBOX"]));
  assert.equal(limiter.totalUnits(), 50);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url.pathname, "/gmail/v1/users/me/messages/batchModify");
  const body = JSON.parse(String(calls[0]!.init.body)) as { ids: string[]; addLabelIds?: string[]; removeLabelIds: string[] };
  assert.equal(body.ids.length, 1000);
  assert.deepEqual(body.removeLabelIds, ["INBOX"]);
  assert.equal(body.addLabelIds, undefined);
  await assert.rejects(client.batchModifyMessages([...ids, "extra"], [], ["INBOX"]), /at most 1000/);
  assert.equal(limiter.totalUnits(), 50, "an oversize call is refused before it spends quota");
});

test("batchModify de-duplicates ids and skips the call when there is nothing to change", async () => {
  const { clock, calls, client } = clientWith(() => new Response(null, { status: 204 }));
  await clock.settle(client.batchModifyMessages(["a", "a", "b"], ["X"], []));
  await clock.settle(client.batchModifyMessages([], [], ["INBOX"]));
  assert.equal(calls.length, 1);
  assert.deepEqual((JSON.parse(String(calls[0]!.init.body)) as { ids: string[] }).ids, ["a", "b"]);
});

test("history replay is bounded", async () => {
  const { clock, client } = clientWith(() => jsonResponse({ history: [{ id: "1" }], nextPageToken: "more", historyId: "9" }));
  await assert.rejects(clock.settle(client.history("1", { maxPages: 3 })), /too large/);
});

test("limiter ordering is stable under many tiny jobs", async () => {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  const order = await drain(clock, limiter, Array.from({ length: 50 }, () => ({ cost: 1 })));
  assert.deepEqual(order, Array.from({ length: 50 }, (_, i) => i));
  await tick();
});

/* ---- Non-idempotent calls are never blind-retried (duplicate sends) ---- */

test("idempotency classification: creates are not replayable, state setters are", () => {
  assert.equal(isIdempotentGmailRequest("POST", "users/me/messages/send"), false);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/drafts"), false);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/labels"), false);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/settings/filters"), false);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/threads/t1/modify"), true);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/messages/batchModify"), true);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/threads/t1/trash"), true);
  assert.equal(isIdempotentGmailRequest("POST", "users/me/watch"), true);
  assert.equal(isIdempotentGmailRequest("PUT", "users/me/drafts/d1"), true);
  assert.equal(isIdempotentGmailRequest("DELETE", "users/me/drafts/d1"), true);
  assert.equal(isIdempotentGmailRequest("GET", "users/me/profile"), true);
});

test("retry policy: 5xx never retries a non-idempotent call; quota still does", () => {
  assert.equal(shouldRetry(503, { message: "x" }, 0, undefined, false), false);
  assert.equal(shouldRetry(500, { message: "x" }, 0, undefined, false), false);
  assert.equal(shouldRetry(503, { message: "x" }, 0, undefined, true), true);
  // Quota rejection happens before processing, so even a send may retry.
  assert.equal(shouldRetry(429, { message: "rate" }, 0, undefined, false), true);
  const rate = { message: "User-rate limit exceeded.", reason: "userRateLimitExceeded" };
  assert.equal(shouldRetry(403, rate, 0, undefined, false), true);
});

test("a 503 on messages.send is not retried and is flagged ambiguous", async () => {
  const { clock, calls, client } = clientWith(() =>
    jsonResponse({ error: { message: "Backend unavailable" } }, { status: 503 }),
  );
  await assert.rejects(clock.settle(client.sendMessage(Buffer.from("raw"))), (error: unknown) => {
    assert.ok(error instanceof GmailAPIError);
    assert.equal(error.ambiguous, true);
    assert.match(error.message, /may have gone through — check Sent/);
    return true;
  });
  assert.equal(calls.length, 1, "exactly one send attempt reaches Gmail");
});

test("a quota rejection on messages.send retries, then succeeds once", async () => {
  const { clock, calls, client } = clientWith((call) =>
    call === 1
      ? jsonResponse(
          { error: { message: "User-rate limit exceeded.", errors: [{ reason: "userRateLimitExceeded" }] } },
          { status: 403 },
        )
      : jsonResponse({ id: "m1", threadId: "t1" }),
  );
  const sent = await clock.settle(client.sendMessage(Buffer.from("raw")));
  assert.equal(sent.id, "m1");
  assert.equal(calls.length, 2);
});

test("a 500 on drafts.create is not retried (no duplicate drafts)", async () => {
  const { clock, calls, client } = clientWith(() =>
    jsonResponse({ error: { message: "boom" } }, { status: 500 }),
  );
  await assert.rejects(clock.settle(client.createDraft(Buffer.from("raw"))), (error: unknown) => {
    assert.ok(error instanceof GmailAPIError);
    assert.equal(error.ambiguous, true);
    assert.match(error.message, /check Drafts/);
    return true;
  });
  assert.equal(calls.length, 1);
});

test("a network failure on messages.send is not retried and is flagged ambiguous", async () => {
  const { clock, calls, client } = clientWith(() => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(clock.settle(client.sendMessage(Buffer.from("raw"))), (error: unknown) => {
    assert.ok(error instanceof GmailAPIError);
    assert.equal(error.ambiguous, true);
    assert.match(error.message, /may have gone through/);
    return true;
  });
  assert.equal(calls.length, 1);
});

test("idempotent writes still retry 5xx and network failures", async () => {
  const flaky = clientWith((call) =>
    call === 1
      ? jsonResponse({ error: { message: "unavailable" } }, { status: 503 })
      : new Response(null, { status: 204 }),
  );
  await flaky.clock.settle(flaky.client.modifyThread("t1", [], ["INBOX"]));
  assert.equal(flaky.calls.length, 2);

  const dropped = clientWith((call) => {
    if (call === 1) throw new TypeError("fetch failed");
    return new Response(null, { status: 204 });
  });
  await dropped.clock.settle(dropped.client.trashThread("t1"));
  assert.equal(dropped.calls.length, 2);
});
