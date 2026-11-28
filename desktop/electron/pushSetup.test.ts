import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIError } from "./gmailApi.js";
import type { WatchState } from "./gmailPush.js";
import { PubSubError } from "./pubsubPull.js";
import { activePushSettings, disablePush, enablePush, type PushSettings, type PushSetupDeps } from "./pushSetup.js";
import { describePushState } from "./pushStatusCopy.js";

const TOPIC = "projects/my-z8l-project/topics/z8l-gmail";
const SUB = "projects/my-z8l-project/subscriptions/z8l-gmail-desktop";
const NOW = 1_800_000_000_000;

function harness(overrides: Partial<PushSetupDeps> = {}, scope = false) {
  const calls: string[] = [];
  let saved: PushSettings | null = null;
  let watchState: WatchState | null = null;
  let hasScope = scope;
  const deps: PushSetupDeps = {
    signedIn: () => true,
    hasScope: () => hasScope,
    requestConsent: async () => {
      calls.push("consent");
      hasScope = true;
    },
    testPull: async (subscription) => {
      calls.push(`pull:${subscription}`);
    },
    watch: async (topic) => {
      calls.push(`watch:${topic}`);
      return { historyId: "900", expiration: String(NOW + 7 * 86_400_000) };
    },
    stopWatch: async () => {
      calls.push("stop");
    },
    saveWatch: (state) => {
      calls.push("saveWatch");
      watchState = state;
    },
    clearWatch: () => {
      calls.push("clearWatch");
      watchState = null;
    },
    load: () => saved,
    save: (settings) => {
      calls.push(`save:${settings.enabled ? "on" : "off"}`);
      saved = settings;
    },
    start: () => calls.push("start"),
    stop: () => calls.push("stopPull"),
    now: () => NOW,
    ...overrides,
  };
  return { deps, calls, saved: () => saved, watchState: () => watchState };
}

test("enable: consent, then a pull test, then watch, then save and start, in that order", async () => {
  const h = harness();
  const result = await enablePush(` ${TOPIC}`, SUB, h.deps);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(h.calls, [
    "save:off",
    "stopPull",
    "consent",
    `pull:${SUB}`,
    `watch:${TOPIC}`,
    "saveWatch",
    "save:on",
    "start",
  ]);
  assert.deepEqual(h.saved(), { topic: TOPIC, subscription: SUB, enabled: true });
  assert.equal(h.watchState()?.topic, TOPIC);
  assert.equal(h.watchState()?.historyId, "900");
});

test("enable skips consent when the permission is already granted", async () => {
  const h = harness({}, true);
  assert.deepEqual(await enablePush(TOPIC, SUB, h.deps), { ok: true });
  assert.ok(!h.calls.includes("consent"));
});

test("invalid names stop before anything touches Google or settings", async () => {
  const h = harness();
  const result = await enablePush("nope", SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "invalid");
    assert.equal(result.field, "topic");
  }
  assert.deepEqual(h.calls, []);
});

test("not signed in: no consent prompt", async () => {
  const h = harness({ signedIn: () => false });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  assert.deepEqual(h.calls, []);
});

test("canceled consent leaves push off, keeps the typed names as a draft, never pulls or watches", async () => {
  const h = harness({
    requestConsent: async () => {
      throw new Error("Sign-in was canceled.");
    },
  });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "consent-canceled");
  assert.deepEqual(h.saved(), { topic: TOPIC, subscription: SUB, enabled: false });
  assert.ok(!h.calls.some((call) => call.startsWith("pull") || call.startsWith("watch") || call === "start"));
});

test("wrong Google account: the message comes through plainly", async () => {
  const h = harness({
    requestConsent: async () => {
      throw new Error("That was other@example.com, but z8l is signed in as me@example.com. Sign in with the same account.");
    },
  });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "consent-failed");
    assert.match(result.message, /same account/);
  }
});

test("subscription not found (404) points at the subscription field", async () => {
  const h = harness({
    testPull: async () => {
      throw new PubSubError(404, "Resource not found");
    },
  });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "subscription-missing");
    assert.equal(result.field, "subscription");
  }
  assert.ok(!h.calls.some((call) => call.startsWith("watch")));
  assert.equal(h.saved()?.enabled, false);
});

test("no subscriber permission (403) is explained, and nothing is watched", async () => {
  const h = harness({
    testPull: async () => {
      throw new PubSubError(403, "User not authorized to perform this action.");
    },
  });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "subscription-denied");
    assert.match(result.message, /Subscriber role/);
  }
  assert.ok(!h.calls.some((call) => call.startsWith("watch")));
});

test("Pub/Sub API disabled (403) names the gcloud fix", async () => {
  const h = harness({
    testPull: async () => {
      throw new PubSubError(403, "Cloud Pub/Sub API has not been used in project 123 before or it is disabled.");
    },
  });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "api-disabled");
    assert.match(result.message, /gcloud services enable pubsub\.googleapis\.com --project my-z8l-project/);
  }
});

test("watch refused (topic missing the Gmail publisher grant) gives the exact grant to add", async () => {
  const h = harness({
    watch: async () => {
      throw new GmailAPIError(403, "Error sending test message to Cloud PubSub");
    },
  });
  const result = await enablePush(TOPIC, SUB, h.deps);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "topic-denied");
    assert.equal(result.field, "topic");
    assert.match(result.message, /gmail-api-push@system\.gserviceaccount\.com/);
  }
  assert.equal(h.saved()?.enabled, false);
  assert.ok(!h.calls.includes("start"));
});

test("offline gives a network message; error text never carries topic or subscription names", async () => {
  const offline = harness({
    testPull: async () => {
      throw new TypeError("fetch failed");
    },
  });
  const a = await enablePush(TOPIC, SUB, offline.deps);
  assert.equal(a.ok, false);
  if (!a.ok) assert.equal(a.reason, "network");

  const odd = harness({
    watch: async () => {
      throw new Error(`boom for ${TOPIC}`);
    },
  });
  const b = await enablePush(TOPIC, SUB, odd.deps);
  assert.equal(b.ok, false);
  if (!b.ok) assert.doesNotMatch(b.message, /my-z8l-project/);
});

test("disable stops pulling, stops the watch, forgets it, and turns the setting off but keeps the names", async () => {
  const h = harness();
  await enablePush(TOPIC, SUB, h.deps);
  h.calls.length = 0;
  await disablePush(h.deps);
  assert.deepEqual(h.calls, ["stopPull", "stop", "clearWatch", "save:off"]);
  assert.deepEqual(h.saved(), { topic: TOPIC, subscription: SUB, enabled: false });
  assert.equal(h.watchState(), null);
});

test("disable still finishes when users.stop fails", async () => {
  const h = harness({
    stopWatch: async () => {
      throw new GmailAPIError(0, "offline");
    },
  });
  await enablePush(TOPIC, SUB, h.deps);
  await disablePush(h.deps);
  assert.equal(h.saved()?.enabled, false);
  assert.equal(h.watchState(), null);
});

test("activePushSettings: .env defaults and unsaved forms never turn push on", () => {
  assert.equal(activePushSettings(null), null);
  assert.equal(activePushSettings(undefined), null);
  assert.equal(activePushSettings({ topic: TOPIC, subscription: SUB, enabled: false }), null);
  assert.equal(activePushSettings({ topic: "bad", subscription: SUB, enabled: true }), null);
  assert.deepEqual(activePushSettings({ topic: TOPIC, subscription: SUB, enabled: true }), { topic: TOPIC, subscription: SUB });
});

test("status copy: off is quiet, only error reads as a problem", () => {
  assert.equal(describePushState("off").tone, "off");
  assert.equal(describePushState("needs-consent").tone, "warn");
  assert.equal(describePushState("active").label, "On");
  const error = describePushState("error", "Subscription not found.");
  assert.equal(error.tone, "error");
  assert.match(error.text, /every minute/);
});
