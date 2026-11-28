import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIError } from "./gmailApi.js";
import {
  GmailPush,
  isNewerThanSynced,
  MIN_REMAINING_MS,
  RENEW_EVERY_MS,
  shouldRenewWatch,
  type WatchState,
} from "./gmailPush.js";
import { ResyncGate } from "./resyncGate.js";
import {
  compareHistoryIds,
  decodeGmailNotification,
  isValidSubscriptionName,
  isValidTopicName,
  PubSubError,
  PubSubPullClient,
  type PubSubReceived,
} from "./pubsubPull.js";
import { FakeClock, jsonResponse, tick } from "./testSupport.js";

const TOPIC = "projects/z8l-prod/topics/gmail-push";
const HOUR = 3_600_000;

function note(email: string, historyId: string, ackId = `ack-${historyId}`): PubSubReceived {
  const data = Buffer.from(JSON.stringify({ emailAddress: email, historyId })).toString("base64");
  return { ackId, message: { data, messageId: ackId } };
}

test("watch renews daily, on a new topic, and when little time is left", () => {
  const now = 1_800_000_000_000;
  const fresh: WatchState = { topic: TOPIC, watchedAt: now - HOUR, expiration: now + 7 * 24 * HOUR - HOUR, historyId: "1" };
  assert.equal(shouldRenewWatch(null, TOPIC, now), true);
  assert.equal(shouldRenewWatch(fresh, TOPIC, now), false);
  assert.equal(shouldRenewWatch(fresh, "projects/other/topics/x", now), true);
  assert.equal(shouldRenewWatch({ ...fresh, watchedAt: now - RENEW_EVERY_MS }, TOPIC, now), true);
  assert.equal(shouldRenewWatch({ ...fresh, expiration: now + MIN_REMAINING_MS - 1 }, TOPIC, now), true);
  assert.equal(shouldRenewWatch({ ...fresh, expiration: now - 1 }, TOPIC, now), true, "expired");
  assert.equal(shouldRenewWatch({ ...fresh, watchedAt: now + HOUR }, TOPIC, now), true, "clock went backwards");
});

test("notification payloads decode and history ids compare as 64-bit numbers", () => {
  assert.deepEqual(decodeGmailNotification(note("a@b.c", "9876543210").message!.data), {
    emailAddress: "a@b.c",
    historyId: "9876543210",
  });
  assert.equal(decodeGmailNotification("not base64 json"), null);
  assert.equal(decodeGmailNotification(undefined), null);
  assert.equal(compareHistoryIds("18446744073709551615", "18446744073709551614"), 1);
  assert.equal(compareHistoryIds("9", "10"), -1);
  assert.equal(isNewerThanSynced("100", "100"), false, "our own echo");
  assert.equal(isNewerThanSynced("101", "100"), true);
  assert.equal(isNewerThanSynced("5", ""), true);
});

test("topic and subscription names are validated", () => {
  assert.equal(isValidTopicName(TOPIC), true);
  assert.equal(isValidSubscriptionName("projects/z8l-prod/subscriptions/gmail-push-z8l"), true);
  assert.equal(isValidTopicName("gmail-push"), false);
  assert.equal(isValidSubscriptionName("projects/x/subscriptions/y"), false);
});

function harness(options: { scope?: boolean; pulls?: (call: number) => PubSubReceived[] | Promise<PubSubReceived[]>; watch?: (call: number) => Promise<{ historyId?: string; expiration?: string }> } = {}) {
  const clock = new FakeClock();
  const watched: number[] = [];
  const acked: string[][] = [];
  const notified: string[] = [];
  const pulls: number[] = [];
  let saved: WatchState | null = null;
  const push = new GmailPush({
    topic: TOPIC,
    hasPubsubScope: () => options.scope ?? true,
    accountEmail: () => "me@example.com",
    watch: async () => {
      watched.push(clock.now());
      if (options.watch) return options.watch(watched.length);
      return { historyId: "100", expiration: String(clock.now() + 7 * 24 * HOUR) };
    },
    pull: {
      pull: async () => {
        pulls.push(clock.now());
        return options.pulls ? options.pulls(pulls.length) : [];
      },
      ack: async (ids) => void acked.push(ids),
    },
    store: { load: () => saved, save: (state) => void (saved = state) },
    onNotify: (id) => void notified.push(id),
    clock,
    random: () => 0,
  });
  return { clock, push, watched, acked, notified, pulls, saved: () => saved };
}

test("without the Pub/Sub scope push stays off and asks for consent", async () => {
  const h = harness({ scope: false });
  h.push.start();
  await tick();
  assert.equal(h.push.status.state, "needs-consent");
  assert.equal(h.push.active, false);
  assert.equal(h.watched.length, 0);
  assert.equal(h.pulls.length, 0);
});

test("start watches once, then pulls; a notification is acked and reported once with the newest id", async () => {
  const h = harness({
    pulls: (call) => (call === 1 ? [note("me@example.com", "120"), note("ME@example.com", "130"), note("other@example.com", "999")] : []),
  });
  h.push.start();
  await h.clock.advance(5000);
  assert.equal(h.watched.length, 1);
  assert.equal(h.push.status.state, "active");
  assert.deepEqual(h.notified, ["130"], "newest for this account only");
  assert.equal(h.acked.flat().length, 3, "every message is acked, including other accounts'");
  assert.ok(h.saved()?.expiration);
  h.push.stop();
});

test("watch is renewed once a day while running", async () => {
  const h = harness();
  h.push.start();
  await h.clock.advance(3 * 24 * HOUR + HOUR);
  assert.equal(h.watched.length, 4, `watch calls ${h.watched.length}`);
  const gaps = h.watched.slice(1).map((at, i) => at - h.watched[i]!);
  assert.ok(gaps.every((gap) => gap >= RENEW_EVERY_MS && gap <= RENEW_EVERY_MS + 31 * 60_000), `gaps ${gaps}`);
  h.push.stop();
});

test("an unexpired saved watch is reused on startup, an old one is renewed", async () => {
  const clock = new FakeClock();
  let watched = 0;
  const make = (saved: WatchState | null) =>
    new GmailPush({
      topic: TOPIC,
      hasPubsubScope: () => true,
      accountEmail: () => "me@example.com",
      watch: async () => {
        watched += 1;
        return { historyId: "1", expiration: String(clock.now() + 7 * 24 * HOUR) };
      },
      pull: { pull: async () => [], ack: async () => {} },
      store: { load: () => saved, save: () => {} },
      onNotify: () => {},
      clock,
    });
  const now = clock.now();
  const fresh: WatchState = { topic: TOPIC, watchedAt: now - 2 * HOUR, expiration: now + 6 * 24 * HOUR, historyId: "1" };
  assert.equal(await make(fresh).ensureWatch(), true);
  assert.equal(watched, 0, "no 100-unit watch call when the saved one is fresh");
  assert.equal(await make({ ...fresh, watchedAt: now - 25 * HOUR }).ensureWatch(), true);
  assert.equal(watched, 1);
  assert.equal(await make({ ...fresh, expiration: now - 1 }).ensureWatch(), true);
  assert.equal(watched, 2, "expired watch is renewed");
});

test("a failing watch reports an error with setup advice and the app keeps running", async () => {
  const h = harness({
    watch: async () => {
      throw new GmailAPIError(403, "User not authorized to perform this action on topic");
    },
  });
  h.push.start();
  await h.clock.advance(1000);
  assert.equal(h.push.status.state, "error");
  assert.match(h.push.status.detail ?? "", /gmail-api-push@system\.gserviceaccount\.com/);
  assert.equal(h.push.active, false);
  assert.equal(h.pulls.length, 0, "no pulling before a watch exists");
  h.push.stop();
});

test("an instantly returning pull cannot hammer Pub/Sub: at most one pull per 20 seconds", async () => {
  const h = harness();
  h.push.start();
  await h.clock.advance(HOUR);
  assert.ok(h.pulls.length <= 3600 / 20 + 2, `pulls in an hour: ${h.pulls.length}`);
  assert.ok(h.pulls.length >= 100);
  h.push.stop();
});

test("pull errors back off exponentially and recover", async () => {
  let calls = 0;
  const h = harness({
    pulls: () => {
      calls += 1;
      if (calls <= 3) throw new Error("socket hang up");
      return calls === 4 ? [note("me@example.com", "200")] : [];
    },
  });
  h.push.start();
  await h.clock.advance(60_000);
  assert.ok(h.pulls.length >= 4);
  const gaps = [1, 2, 3].map((i) => h.pulls[i]! - h.pulls[i - 1]!);
  assert.deepEqual(gaps, [5000, 10_000, 20_000]);
  assert.deepEqual(h.notified, ["200"]);
  assert.equal(h.push.status.state, "active");
  h.push.stop();
});

test("a missing subscription is a slow-retry setup error", async () => {
  const h = harness({
    pulls: () => {
      throw new PubSubError(404, "Resource not found (resource=nope).");
    },
  });
  h.push.start();
  await h.clock.advance(HOUR);
  assert.equal(h.push.status.state, "error");
  assert.match(h.push.status.detail ?? "", /subscription not found/i);
  assert.ok(h.pulls.length <= 6, `retries are slow: ${h.pulls.length}`);
  h.push.stop();
});

test("stop ends the loops", async () => {
  const h = harness();
  h.push.start();
  await h.clock.advance(1000);
  h.push.stop();
  const before = h.pulls.length;
  await h.clock.advance(HOUR);
  assert.equal(h.pulls.length, before);
  assert.equal(h.push.status.state, "off");
});

/* ---- Pub/Sub REST client ---- */

test("pull posts to the subscription, acks by id, and refreshes the token once on 401", async () => {
  const tokens: boolean[] = [];
  const seen: { url: string; body: string; auth: string }[] = [];
  let first = true;
  const client = new PubSubPullClient("projects/p-12345/subscriptions/sub", {
    getToken: async (force) => {
      tokens.push(Boolean(force));
      return force ? "fresh" : "stale";
    },
    fetchImpl: (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), body: String(init.body), auth: String((init.headers as Record<string, string>).Authorization) });
      if (first) {
        first = false;
        return jsonResponse({ error: { message: "expired" } }, { status: 401 });
      }
      return jsonResponse({ receivedMessages: [note("a@b.c", "5")] });
    }) as unknown as typeof fetch,
  });
  const got = await client.pull();
  assert.equal(got.length, 1);
  assert.deepEqual(tokens, [false, true]);
  assert.equal(seen[1]!.auth, "Bearer fresh");
  assert.equal(seen[0]!.url, "https://pubsub.googleapis.com/v1/projects/p-12345/subscriptions/sub:pull");
  await client.ack(["ack-5"]);
  assert.match(seen[2]!.url, /:acknowledge$/);
  assert.equal(JSON.parse(seen[2]!.body).ackIds[0], "ack-5");
});

test("pull surfaces 404 and 403 as typed errors", async () => {
  const make = (status: number) =>
    new PubSubPullClient("projects/p-12345/subscriptions/sub", {
      getToken: async () => "t",
      fetchImpl: (async () => jsonResponse({ error: { message: "nope" } }, { status })) as unknown as typeof fetch,
    });
  await assert.rejects(make(404).pull(), (e: unknown) => e instanceof PubSubError && e.isNotFound);
  await assert.rejects(make(403).pull(), (e: unknown) => e instanceof PubSubError && e.isPermission);
});

/* ---- bounded full resync ---- */

test("automatic full resyncs back off: 10 min, 20 min, 40 min, capped, reset after a quiet day", () => {
  const clock = new FakeClock();
  const gate = new ResyncGate(clock);
  assert.equal(gate.tryAcquire(), true);
  assert.equal(gate.tryAcquire(), false);
  clock.advanceToNext();
  void clock.sleep(10 * 60_000 + 1);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), true);
  void clock.sleep(10 * 60_000 + 1);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), false, "second wait is 20 minutes");
  assert.ok(gate.retryInMs() > 9 * 60_000);
  void clock.sleep(25 * 60 * 60_000);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), true);
  void clock.sleep(10 * 60_000 + 1);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), true, "reset to 10 minutes after a quiet day");
});
