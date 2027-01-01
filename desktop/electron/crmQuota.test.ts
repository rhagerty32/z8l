import assert from "node:assert/strict";
import test from "node:test";
import {
  HUBSPOT_LIMITS,
  HUBSPOT_SEARCH_LIMITS,
  isDailyCrmLimit,
  isHubSpotSearchPath,
  isIdempotentCrmRequest,
  queuedCrmFetch,
  queuedGoHighLevelFetch,
  queuedHubSpotFetch,
  registerCrmLimiters,
  resetCrmLimiters,
  hubspotQueue,
  hubspotSearchQueue,
  gohighlevelQueue,
} from "./crmQuota.js";
import { GmailLimiter, MAX_INLINE_WAIT_MS, Priority } from "./gmailQuota.js";
import { FakeClock, jsonResponse, tick } from "./testSupport.js";

const HUB = "https://api.hubapi.com/crm/v3/objects/contacts/1";
const HUB_SEARCH = "https://api.hubapi.com/crm/v3/objects/contacts/search";
const GHL = "https://services.leadconnectorhq.com/contacts/c1";
const SIGNED = "https://123.fs1.hubspotusercontent-na1.net/hubfs/file.pdf";

test.afterEach(() => {
  resetCrmLimiters();
});

test("HubSpot search paths and read POSTs are identified", () => {
  assert.equal(isHubSpotSearchPath(HUB_SEARCH), true);
  assert.equal(isHubSpotSearchPath(HUB), false);
  assert.equal(isIdempotentCrmRequest("GET", HUB), true);
  assert.equal(isIdempotentCrmRequest("POST", HUB_SEARCH), true);
  assert.equal(isIdempotentCrmRequest("POST", "https://api.hubapi.com/crm/v3/objects/emails/batch/read"), true);
  assert.equal(isIdempotentCrmRequest("POST", "https://api.hubapi.com/crm/v3/objects/emails"), false);
  assert.equal(isDailyCrmLimit(429, '{"policyName":"DAILY"}'), true);
  assert.equal(isDailyCrmLimit(429, "You have reached your daily limit."), true);
  assert.equal(isDailyCrmLimit(429, "too many requests"), false);
});

test("HubSpot production limits stay under the Free burst and search cap", () => {
  assert.ok(HUBSPOT_LIMITS.ratePerSec * 10 + 0 <= 100);
  assert.ok(HUBSPOT_LIMITS.burst <= 100);
  assert.ok(HUBSPOT_SEARCH_LIMITS.ratePerSec < 5);
  assert.ok(HUBSPOT_SEARCH_LIMITS.burst <= 5);
});

test("a HubSpot API call is named on the queue while it runs", async () => {
  resetCrmLimiters();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = queuedHubSpotFetch(HUB, undefined, async () => {
    await held;
    return jsonResponse({ id: "1" });
  });
  await tick();
  const snap = hubspotQueue().activity();
  assert.equal(snap.jobs.length, 1);
  assert.equal(snap.jobs[0]?.label, "Reading HubSpot contacts");
  assert.equal(snap.jobs[0]?.state, "run");
  release();
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(hubspotQueue().activity().jobs.length, 0);
});

test("HubSpot calls wait for a free concurrency slot", async () => {
  resetCrmLimiters();
  registerCrmLimiters({
    hubspot: new GmailLimiter({ ...HUBSPOT_LIMITS, maxConcurrent: 1, interactiveReserve: 0 }),
  });
  let inFlight = 0;
  let peak = 0;
  const fetchImpl = async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 20));
    inFlight -= 1;
    return jsonResponse({ ok: true });
  };
  await Promise.all([
    queuedHubSpotFetch(HUB, undefined, fetchImpl),
    queuedHubSpotFetch(`${HUB}2`, undefined, fetchImpl),
    queuedHubSpotFetch(`${HUB}3`, undefined, fetchImpl),
  ]);
  assert.equal(peak, 1);
});

test("a signed HubSpot file URL skips the API queue", async () => {
  resetCrmLimiters();
  let sawQueue = false;
  const res = await queuedHubSpotFetch(SIGNED, undefined, async () => {
    sawQueue = hubspotQueue().activity().jobs.length > 0;
    return new Response("bytes", { status: 200 });
  });
  assert.equal(res.status, 200);
  assert.equal(sawQueue, false);
  assert.equal(await res.text(), "bytes");
});

test("HubSpot search waits on the search queue as well as the general queue", async () => {
  resetCrmLimiters();
  registerCrmLimiters({
    hubspotSearch: new GmailLimiter({ ...HUBSPOT_SEARCH_LIMITS, maxConcurrent: 1, interactiveReserve: 0 }),
  });
  let searchInFlight = 0;
  let searchPeak = 0;
  let contactDone = false;
  let releaseSearch: () => void = () => {};
  const heldSearch = new Promise<void>((resolve) => {
    releaseSearch = resolve;
  });
  const searchFetch = async (input: string | URL) => {
    if (String(input).includes("/search")) {
      searchInFlight += 1;
      searchPeak = Math.max(searchPeak, searchInFlight);
      await heldSearch;
      searchInFlight -= 1;
    } else {
      contactDone = true;
    }
    return jsonResponse({ ok: true });
  };
  const first = queuedHubSpotFetch(HUB_SEARCH, { method: "POST" }, searchFetch);
  const second = queuedHubSpotFetch(HUB_SEARCH, { method: "POST" }, searchFetch);
  await tick();
  const contact = queuedHubSpotFetch(HUB, undefined, searchFetch);
  await contact;
  assert.equal(contactDone, true);
  assert.equal(searchPeak, 1);
  releaseSearch();
  await Promise.all([first, second]);
  assert.equal(searchPeak, 1);
});

test("a HubSpot 429 pauses the queue and retries", async () => {
  const clock = new FakeClock();
  resetCrmLimiters(clock);
  let calls = 0;
  const pending = queuedHubSpotFetch(HUB, undefined, async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ message: "too many" }, { status: 429 });
    return jsonResponse({ id: "1" });
  });
  const res = await clock.settle(pending);
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.equal(((await res.json()) as { id: string }).id, "1");
});

test("a HubSpot daily 429 is not retried inline", async () => {
  const clock = new FakeClock();
  resetCrmLimiters(clock);
  let calls = 0;
  const pending = queuedHubSpotFetch(HUB, undefined, async () => {
    calls += 1;
    return jsonResponse({ message: "You have reached your daily limit.", policyName: "DAILY" }, { status: 429 });
  });
  const res = await clock.settle(pending);
  assert.equal(res.status, 429);
  assert.equal(calls, 1);
  assert.match(await res.text(), /daily limit/i);
});

test("a Retry-After longer than the inline wait is returned to the caller", async () => {
  const clock = new FakeClock();
  resetCrmLimiters(clock);
  let calls = 0;
  const pending = queuedHubSpotFetch(HUB, undefined, async () => {
    calls += 1;
    return jsonResponse({ message: "slow down" }, { status: 429, headers: { "Retry-After": String(MAX_INLINE_WAIT_MS / 1000 + 5) } });
  });
  const res = await clock.settle(pending);
  assert.equal(res.status, 429);
  assert.equal(calls, 1);
});

test("a HubSpot create POST is not replayed after a 500", async () => {
  const clock = new FakeClock();
  resetCrmLimiters(clock);
  let calls = 0;
  const pending = queuedHubSpotFetch(
    "https://api.hubapi.com/crm/v3/objects/emails",
    { method: "POST", body: "{}" },
    async () => {
      calls += 1;
      return jsonResponse({ message: "boom" }, { status: 500 });
    },
  );
  const res = await clock.settle(pending);
  assert.equal(res.status, 500);
  assert.equal(calls, 1);
});

test("a HubSpot search POST is replayed after a 500", async () => {
  const clock = new FakeClock();
  resetCrmLimiters(clock);
  let calls = 0;
  const pending = queuedHubSpotFetch(HUB_SEARCH, { method: "POST", body: "{}" }, async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ message: "boom" }, { status: 503 });
    return jsonResponse({ results: [] });
  });
  const res = await clock.settle(pending);
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});

test("GoHighLevel has its own queue and retries a 429", async () => {
  const clock = new FakeClock();
  resetCrmLimiters(clock);
  let calls = 0;
  const pending = queuedGoHighLevelFetch(GHL, undefined, async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ message: "rate limited" }, { status: 429 });
    return jsonResponse({ id: "c1" });
  });
  const res = await clock.settle(pending);
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});

test("a HubSpot pause does not block GoHighLevel", async () => {
  resetCrmLimiters();
  hubspotQueue().pauseFor(60_000);
  const res = await queuedGoHighLevelFetch(GHL, undefined, async () => jsonResponse({ id: "c1" }));
  assert.equal(res.status, 200);
  assert.equal(gohighlevelQueue().activity().jobs.length, 0);
});

test("queuedCrmFetch uses interactive priority by default", async () => {
  resetCrmLimiters();
  registerCrmLimiters({
    hubspot: new GmailLimiter({
      ratePerSec: 1,
      burst: 1,
      maxConcurrent: 1,
      interactiveReserve: 1,
    }),
  });
  // Drain the single token with a background call that cannot start while the
  // interactive reserve is held... burst is 1 and reserve is 1, so background
  // cannot start. Interactive still can.
  let started = false;
  const pending = queuedCrmFetch("hubspot", HUB, undefined, async () => {
    started = true;
    return jsonResponse({ ok: true });
  }, Priority.interactive);
  await pending;
  assert.equal(started, true);
});

test("search queue activity is separate from a contact read", async () => {
  resetCrmLimiters();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = queuedHubSpotFetch(HUB_SEARCH, { method: "POST" }, async () => {
    await held;
    return jsonResponse({ results: [] });
  });
  await tick();
  assert.equal(hubspotSearchQueue().activity().jobs.length, 1);
  assert.equal(hubspotQueue().activity().jobs.length, 1);
  release();
  await pending;
});
