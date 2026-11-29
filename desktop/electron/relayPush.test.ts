import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIError } from "./gmailApi.js";
import type { WatchState } from "./gmailPush.js";
import { parseRelayConfig } from "./relayConfig.js";
import {
  clampPollSec,
  listenOnce,
  RelayError,
  RelayPush,
  registerWithRelay,
  RENEW_CHECK_MS,
  TOKEN_REFRESH_LEAD_MS,
  type RegisterResult,
} from "./relayPush.js";
import { FakeClock, jsonResponse, tick } from "./testSupport.js";

const CONFIG = parseRelayConfig("https://z8l-push-relay.vercel.app")!;
const WATCH_TOPIC = "projects/z8l-prod/topics/z8l-gmail";
const HOUR = 3_600_000;
const START = 1_800_000_000_000;

type Listen = { status?: number; historyId?: string | null; pollSec?: number };

function harness(
  options: {
    registerStatus?: () => number;
    listen?: () => Listen;
    watch?: () => Promise<{ historyId?: string; expiration?: string }>;
    saved?: WatchState | null;
  } = {},
) {
  const clock = new FakeClock(START);
  const calls: Array<{ url: string; method?: string; auth?: string }> = [];
  const tokenCalls: boolean[] = [];
  const notes: string[] = [];
  const logs: string[] = [];
  const watchCalls: string[] = [];
  let catchUps = 0;
  let registers = 0;
  let listens = 0;
  let saved: WatchState | null = options.saved ?? null;
  const push = new RelayPush({
    config: CONFIG,
    accessToken: async (force) => {
      tokenCalls.push(Boolean(force));
      return force ? "ya29.refreshed" : "ya29.access";
    },
    fetch: async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init?.method, auth: headers.authorization });
      if (url.endsWith("/api/gmail-register")) {
        const status = options.registerStatus?.() ?? 200;
        if (status !== 200) return jsonResponse({ error: "no" }, { status });
        registers += 1;
        const body: RegisterResult = {
          channel: "a".repeat(32),
          token: `token-${registers}`,
          expiresAt: Math.floor(clock.now() / 1000) + 3600,
          watchTopic: WATCH_TOPIC,
          pollSec: 30,
        };
        return jsonResponse(body);
      }
      if (url.endsWith("/api/gmail-listen")) {
        listens += 1;
        const answer = options.listen?.() ?? {};
        if (answer.status && answer.status !== 200) return jsonResponse({ error: "no" }, { status: answer.status });
        return jsonResponse({ historyId: answer.historyId ?? null, pollSec: answer.pollSec ?? 30 });
      }
      return jsonResponse({}, { status: 404 });
    },
    watch: async (topic) => {
      watchCalls.push(topic);
      if (options.watch) return options.watch();
      return { historyId: "100", expiration: String(clock.now() + 7 * 24 * HOUR) };
    },
    store: { load: () => saved, save: (state) => void (saved = state) },
    onNotify: (id) => notes.push(id),
    onCatchUp: () => void (catchUps += 1),
    clock,
    log: (m) => logs.push(m),
    random: () => 0,
  });
  return {
    clock,
    calls,
    tokenCalls,
    notes,
    logs,
    push,
    watchCalls,
    get catchUps() {
      return catchUps;
    },
    get listens() {
      return listens;
    },
    get registers() {
      return registers;
    },
    get saved() {
      return saved;
    },
  };
}

type Harness = ReturnType<typeof harness>;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await tick();
}

/** Let `seconds` of virtual time pass, in one-second steps so timers and promise chains interleave naturally. */
async function run(h: Harness, seconds: number): Promise<void> {
  for (let i = 0; i < seconds; i += 1) await h.clock.advance(1000);
  await settle();
}

test("config: only a plain https origin turns the relay on", () => {
  assert.deepEqual(parseRelayConfig("https://z8l-push-relay.vercel.app/"), { baseUrl: "https://z8l-push-relay.vercel.app" });
  assert.deepEqual(parseRelayConfig(" https://relay.example.com "), { baseUrl: "https://relay.example.com" });
  assert.equal(parseRelayConfig("http://relay.example.com"), null);
  assert.equal(parseRelayConfig(""), null);
  assert.equal(parseRelayConfig(null), null);
  assert.equal(parseRelayConfig("https://relay.example.com/api"), null);
  assert.equal(parseRelayConfig("https://relay.example.com/?x=1"), null);
  assert.equal(parseRelayConfig("https://user:pw@relay.example.com"), null);
  assert.equal(parseRelayConfig("not a url"), null);
});

test("poll interval from the server is clamped to 10..300 s", () => {
  assert.equal(clampPollSec(30), 30);
  assert.equal(clampPollSec(1), 10);
  assert.equal(clampPollSec(100000), 300);
  assert.equal(clampPollSec("fast"), 30);
  assert.equal(clampPollSec(undefined), 30);
});

test("register: sends the Google access token as a bearer header, retries once with a refreshed token on 401", async () => {
  let call = 0;
  const tokens: boolean[] = [];
  const good: RegisterResult = { channel: "a".repeat(32), token: "t", expiresAt: 1, watchTopic: WATCH_TOPIC, pollSec: 5000 };
  const deps = {
    config: CONFIG,
    accessToken: async (force?: boolean) => (tokens.push(Boolean(force)), force ? "fresh" : "old"),
    fetch: async (_url: string, init?: RequestInit) => {
      call += 1;
      const auth = (init?.headers as Record<string, string>).authorization;
      return call === 1 ? jsonResponse({}, { status: 401 }) : auth === "Bearer fresh" ? jsonResponse(good) : jsonResponse({}, { status: 500 });
    },
  };
  const result = await registerWithRelay(deps);
  assert.equal(result.token, "t");
  assert.equal(result.pollSec, 300, "the server's interval is clamped");
  assert.deepEqual(tokens, [false, true]);
  await assert.rejects(registerWithRelay({ ...deps, fetch: async () => jsonResponse({}, { status: 403 }) }), (e) => e instanceof RelayError && e.status === 403 && e.isSetup);
  await assert.rejects(registerWithRelay({ ...deps, fetch: async () => jsonResponse({ channel: "x" }) }), (e) => e instanceof RelayError);
  await assert.rejects(registerWithRelay({ ...deps, fetch: async () => jsonResponse({ ...good, watchTopic: "nope" }) }), (e) => e instanceof RelayError);
});

test("listen: one GET with the relay token; junk historyIds read as none", async () => {
  const seen: Array<{ url: string; method?: string; auth?: string }> = [];
  const make = (body: unknown, status = 200) => ({
    config: CONFIG,
    fetch: async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method, auth: (init?.headers as Record<string, string>).authorization });
      return jsonResponse(body, { status });
    },
  });
  assert.deepEqual(await listenOnce(make({ historyId: "42", pollSec: 45 }), "tok"), { historyId: "42", pollSec: 45 });
  assert.deepEqual(seen[0], { url: "https://z8l-push-relay.vercel.app/api/gmail-listen", method: "GET", auth: "Bearer tok" });
  assert.deepEqual(await listenOnce(make({ historyId: "oops", pollSec: 30 }), "tok"), { historyId: null, pollSec: 30 });
  assert.deepEqual(await listenOnce(make({ historyId: null }), "tok"), { historyId: null, pollSec: 30 });
  await assert.rejects(listenOnce(make({}, 503), "tok"), (e) => e instanceof RelayError && e.status === 503);
});

test("start: registers, watches the relay's topic once, listens, and is On after the first answer", async () => {
  const h = harness();
  h.push.start();
  assert.equal(h.push.status.state, "starting");
  await settle();
  assert.equal(h.calls[0]!.url, "https://z8l-push-relay.vercel.app/api/gmail-register");
  assert.equal(h.calls[0]!.auth, "Bearer ya29.access");
  assert.deepEqual(h.watchCalls, [WATCH_TOPIC]);
  assert.equal(h.saved?.topic, WATCH_TOPIC);
  assert.equal(h.calls[1]!.url, "https://z8l-push-relay.vercel.app/api/gmail-listen");
  assert.equal(h.calls[1]!.auth, "Bearer token-1");
  assert.equal(h.push.status.state, "active");
  assert.equal(h.push.active, true);
  assert.equal(h.catchUps, 1, "one catch-up check on the first answer");
  assert.ok(h.push.status.watchExpiresAt! > h.clock.now());
  h.push.stop();
  assert.equal(h.push.status.state, "off");
});

test("a new historyId becomes one nudge; the first answer after start is covered by the catch-up, repeats and older ids are ignored", async () => {
  let current: Listen = { historyId: "500" };
  const h = harness({ listen: () => current });
  h.push.start();
  await settle();
  assert.deepEqual(h.notes, [], "startup: the catch-up check covers the ping that was already waiting");
  assert.equal(h.catchUps, 1);
  await run(h, 31);
  assert.deepEqual(h.notes, [], "same id again is not a ping");
  current = { historyId: "503" };
  await run(h, 31);
  assert.deepEqual(h.notes, ["503"]);
  current = { historyId: "503" };
  await run(h, 31);
  current = { historyId: "502" };
  await run(h, 31);
  assert.deepEqual(h.notes, ["503"], "repeat and older are ignored");
  current = { historyId: "18446744073709551615" };
  await run(h, 31);
  assert.deepEqual(h.notes, ["503", "18446744073709551615"], "64-bit ids compare correctly");
  assert.ok(h.push.status.lastNotificationAt);
  h.push.stop();
});

test("the relay sets the pace: pollSec from the server is honoured, with a little jitter at most", async () => {
  let answer: Listen = { pollSec: 60 };
  const h = harness({ listen: () => answer });
  h.push.start();
  await settle();
  assert.equal(h.listens, 1);
  await run(h, 59);
  assert.equal(h.listens, 1, "no second ask before the interval");
  await run(h, 8);
  assert.equal(h.listens, 2);
  answer = { pollSec: 10 };
  await run(h, 66);
  const after = h.listens;
  await run(h, 11);
  assert.equal(h.listens, after + 1, "now every 10 s");
  h.push.stop();
});

test("one cheap request per poll: two a minute at 30 s, and a single register while the token lives", async () => {
  const h = harness();
  h.push.start();
  await run(h, 2900);
  const listens = h.calls.filter((c) => c.url.endsWith("/gmail-listen")).length;
  assert.ok(listens >= 95 && listens <= 98, `about 2900/30 polls, got ${listens}`);
  assert.equal(h.calls.filter((c) => c.url.endsWith("/gmail-register")).length, 1);
  h.push.stop();
});

test("a failing relay (limit hit or down) shows Error after three tries, stops active, and recovers with a catch-up", async () => {
  let status = 503;
  const h = harness({ listen: () => (status === 200 ? {} : { status }) });
  h.push.start();
  await run(h, 30);
  assert.equal(h.push.active, false, "not active, so the sync worker keeps its 60 s poll");
  await run(h, 20 * 60);
  assert.equal(h.push.status.state, "error");
  assert.match(h.push.status.detail ?? "", /free limit or switched off/);
  assert.equal(h.catchUps, 0);
  status = 200;
  await run(h, 6 * 60);
  assert.equal(h.push.status.state, "active");
  assert.equal(h.push.status.detail, undefined);
  assert.equal(h.catchUps, 1, "caught up after the gap");
  h.push.stop();
});

test("failures back off instead of hammering the relay", async () => {
  const h = harness({ listen: () => ({ status: 503 }) });
  h.push.start();
  await run(h, 10 * 60);
  assert.ok(h.listens <= 9, `exponential backoff, got ${h.listens} listens in 10 minutes`);
  h.push.stop();
});

test("an expired token mid-session means register again at once; a token refused straight away backs off", async () => {
  let n = 0;
  const h = harness({ listen: () => (++n === 3 ? { status: 401 } : {}) });
  h.push.start();
  await run(h, 100);
  assert.equal(h.registers, 2, "one routine re-register after the 401");
  assert.equal(h.push.status.state, "active");
  h.push.stop();
  const refused = harness({ listen: () => ({ status: 401 }) });
  refused.push.start();
  await run(refused, 60);
  assert.ok(refused.registers <= 6, `not a tight loop, got ${refused.registers}`);
  refused.push.stop();
});

test("a refused account (4xx at register) backs off slowly", async () => {
  const h = harness({ registerStatus: () => 403 });
  h.push.start();
  await run(h, 14 * 60);
  assert.equal(h.registers, 0);
  assert.equal(h.calls.filter((c) => c.url.endsWith("/gmail-register")).length, 1);
  await run(h, 2 * 60);
  assert.equal(h.calls.filter((c) => c.url.endsWith("/gmail-register")).length, 2);
  h.push.stop();
});

test("the listen token is renewed before it expires, without an error or a catch-up", async () => {
  const h = harness();
  h.push.start();
  await settle();
  assert.equal(h.registers, 1);
  await run(h, 3600 - TOKEN_REFRESH_LEAD_MS / 1000 + 40);
  assert.equal(h.registers, 2, "registered again ahead of expiry");
  assert.ok(h.calls.some((c) => c.auth === "Bearer token-2"), "later polls use the new token");
  assert.equal(h.push.active, true);
  assert.equal(h.catchUps, 1, "routine renewal is not a gap");
  h.push.stop();
});

test("the Gmail watch is renewed daily while polling", async () => {
  const h = harness();
  h.push.start();
  await settle();
  assert.equal(h.watchCalls.length, 1);
  for (let t = 0; t < 25 * HOUR; t += RENEW_CHECK_MS) await run(h, RENEW_CHECK_MS / 1000);
  assert.equal(h.watchCalls.length, 2, "renewed once after 24 h");
  assert.equal(h.push.active, true);
  h.push.stop();
});

test("Gmail refusing the relay's topic shows Error and nothing is polled", async () => {
  const h = harness({
    watch: async () => {
      throw new GmailAPIError(403, "User not authorized to perform this action");
    },
  });
  h.push.start();
  await run(h, 60);
  assert.equal(h.listens, 0, "no point listening without a watch");
  assert.equal(h.push.active, false);
  h.push.stop();
});

test("stop ends everything and nothing restarts afterwards", async () => {
  const h = harness();
  h.push.start();
  await settle();
  h.push.stop();
  const calls = h.calls.length;
  await run(h, 600);
  assert.equal(h.calls.length, calls);
  assert.equal(h.push.status.state, "off");
});

test("a saved fresh watch for the relay topic is reused, a different topic is replaced", async () => {
  const fresh: WatchState = { topic: WATCH_TOPIC, watchedAt: START - HOUR, expiration: START + 6 * 24 * HOUR, historyId: "1" };
  const reuse = harness({ saved: fresh });
  reuse.push.start();
  await settle();
  assert.equal(reuse.watchCalls.length, 0);
  reuse.push.stop();
  const other = harness({ saved: { ...fresh, topic: "projects/mine/topics/own" } });
  other.push.start();
  await settle();
  assert.deepEqual(other.watchCalls, [WATCH_TOPIC]);
  other.push.stop();
});
