import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ANALYTICS_EVENTS,
  capturePosthogEvent,
  createPosthogBatcher,
  parsePosthogConfig,
  sanitizeAnalyticsEvent,
  companionEvents,
  fetchPosthogFeatureFlags,
  purgePosthogQueue,
  uuidV7,
  type PosthogBatcherDeps,
} from "./posthog.js";

type FetchCall = { url: string; body: Record<string, unknown> };

function telemetryDir(enabled: boolean): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-posthog-"));
  if (enabled) setOptIn(dir, true);
  return dir;
}

function setOptIn(dir: string, enabled: boolean): void {
  fs.writeFileSync(
    path.join(dir, "state.json"),
    JSON.stringify({
      crashEnabled: false,
      usageEnabled: enabled,
      installId: enabled ? "install-1" : null,
    }),
  );
}

function makeDeps(
  dir: string,
  calls: FetchCall[],
  overrides: Partial<PosthogBatcherDeps> = {},
): PosthogBatcherDeps {
  return {
    config: () => parsePosthogConfig("phc_abc", null),
    telemetryDir: dir,
    appVersion: "0.1.46",
    osVersion: "26.0",
    environment: "development",
    sessionId: "session-test",
    fetchFn: (async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      return { ok: true, status: 200 };
    }) as unknown as typeof fetch,
    ...overrides,
  };
}

function batchOf(call: FetchCall): Record<string, unknown>[] {
  return call.body.batch as Record<string, unknown>[];
}

function propsOf(entry: Record<string, unknown>): Record<string, unknown> {
  return entry.properties as Record<string, unknown>;
}

test("parsePosthogConfig requires a phc_ project key, defaults to US host", () => {
  assert.equal(parsePosthogConfig(null, null), null);
  assert.equal(parsePosthogConfig("phx_personal", null), null);
  assert.deepEqual(parsePosthogConfig("phc_abc", null), {
    apiKey: "phc_abc",
    host: "https://us.i.posthog.com",
  });
  assert.equal(
    parsePosthogConfig("phc_abc", "https://eu.i.posthog.com")?.host,
    "https://eu.i.posthog.com",
  );
  assert.equal(parsePosthogConfig("phc_abc", "http://us.i.posthog.com"), null);
});

test("capture is inert without opt-in, tags super properties when on", async () => {
  const dir = telemetryDir(false);
  const calls: FetchCall[] = [];
  const deps = makeDeps(dir, calls);
  assert.equal(await capturePosthogEvent(deps, "app_launched"), false);
  assert.equal(calls.length, 0);

  setOptIn(dir, true);
  assert.equal(await capturePosthogEvent(deps, "app_launched"), true);
  assert.equal(calls[0].url, "https://us.i.posthog.com/capture/");
  assert.equal(calls[0].body.distinct_id, "install-1");
  const props = propsOf(calls[0].body);
  assert.equal(props.environment, "development");
  assert.equal(props.version, "0.1.46");
  assert.equal(props.platform, "macos");
  assert.equal(props.os, "macOS");
  assert.equal(props.session_id, "session-test");
  assert.equal(props.$session_id, "session-test");
  assert.equal(props.$window_id, "session-test");
  assert.equal(props.$process_person_profile, true);
  assert.equal(props.$is_identified, false);
  assert.equal(props.$device_type, "Desktop");
  // app_launched also emits $screen + $pageview so starter-dashboard
  // active users / sessions / views / DAU count the launch.
  assert.deepEqual(calls.map((c) => c.body.event), ["app_launched", "$identify", "$screen", "$pageview"]);
  const set = propsOf(calls[1].body).$set as Record<string, unknown>;
  assert.equal(set.app_version, "0.1.46");
  assert.equal(set.environment, "development");
  assert.equal(props.$geoip_disable, true);
  assert.equal(props.$device_id, "install-1");
  assert.equal(propsOf(calls[2].body).$screen_name, "app");
  assert.equal(propsOf(calls[3].body).$pathname, "/app");
  assert.equal(propsOf(calls[3].body).$session_id, "session-test");
});

test("uuidV7 mints PostHog session-format ids; companions map screens", () => {
  assert.match(uuidV7(0), /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const screen = sanitizeAnalyticsEvent("screen_viewed", { screen: "mailbox_inbox" });
  assert.ok(screen);
  assert.deepEqual(companionEvents(screen).map((e) => e.event), ["$screen", "$pageview"]);
  assert.equal(companionEvents(screen)[0].properties.$screen_name, "mailbox_inbox");
  assert.equal(companionEvents(screen)[1].properties.$current_url, "z8l://app/mailbox_inbox");
  const settings = sanitizeAnalyticsEvent("settings_opened", { screen: "general" });
  assert.ok(settings);
  assert.equal(companionEvents(settings)[0].properties.$screen_name, "settings_general");
  const feature = sanitizeAnalyticsEvent("feature_used", { feature: "todo" });
  assert.ok(feature);
  assert.deepEqual(companionEvents(feature), []);
});

test("sanitizer drops mail content, addresses, queries, and unknown keys", () => {
  const sanitized = sanitizeAnalyticsEvent("search_performed", {
    query: "invoice from alice@example.com",
    subject: "Your invoice is ready",
    email: "alice@example.com",
    sender: "alice@example.com",
    recipient: "bob@example.com",
    body: "secret mail body",
    thread_id: "18f2a1b2c3d4e5f6",
    message_id: "18f2a1b2c3d4e5f7",
    url: "https://example.com/private",
    error_message: "failed for alice@example.com",
    result_count: 7,
    duration_ms: 123,
  });
  assert.deepEqual(sanitized, {
    event: "search_performed",
    properties: { result_count: 7, duration_ms: 123 },
  });
});

test("sanitizer rejects unknown events and free-form string values", () => {
  assert.equal(sanitizeAnalyticsEvent("email_opened", {}), null);
  assert.equal(sanitizeAnalyticsEvent("subject_viewed", { subject: "hi" }), null);
  assert.equal(sanitizeAnalyticsEvent(42, {}), null);
  assert.equal(sanitizeAnalyticsEvent(null), null);

  const sanitized = sanitizeAnalyticsEvent("feature_used", {
    feature: "scheduled send", // spaces: free-form, dropped
    view: "inbox",
    theme: "dark",
    plugin: "ticktick",
    step: "welcome",
    error_type: "TypeError",
    setting: "show_avatars",
    enabled: true,
    count: 3,
    duration_ms: Number.NaN,
    latency_ms: Number.POSITIVE_INFINITY,
    nested: { feature: "snooze" },
    list: ["snooze"],
    nothing: null,
  });
  assert.deepEqual(sanitized?.properties, {
    view: "inbox",
    theme: "dark",
    plugin: "ticktick",
    step: "welcome",
    error_type: "TypeError",
    setting: "show_avatars",
    enabled: true,
    count: 3,
  });

  // Non-object properties are ignored, not fatal (untrusted IPC input).
  assert.deepEqual(sanitizeAnalyticsEvent("app_launched", "junk")?.properties, {});
  assert.deepEqual(sanitizeAnalyticsEvent("app_launched", ["junk"])?.properties, {});
  assert.deepEqual(sanitizeAnalyticsEvent("app_launched")?.properties, {});
});

test("sanitizer accepts every allowlisted event, strips reserved super props", () => {
  for (const event of ANALYTICS_EVENTS) {
    assert.equal(sanitizeAnalyticsEvent(event, {})?.event, event);
  }
  const sanitized = sanitizeAnalyticsEvent("setting_changed", {
    setting: "theme",
    value: "dark",
    environment: "production", // reserved: cannot spoof dev/prod
    version: "9.9.9", // reserved super property
    platform: "windows",
    os: "Windows",
    session_id: "attacker-controlled",
    $set: { email: "alice@example.com" },
    update_version: "0.2.0",
  });
  assert.deepEqual(sanitized?.properties, {
    setting: "theme",
    value: "dark",
    update_version: "0.2.0",
  });
});

test("capturePosthogEvent drops unknown events and sanitizes properties", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const deps = makeDeps(dir, calls);
  assert.equal(await capturePosthogEvent(deps, "email_opened", { subject: "hi" }), false);
  assert.equal(calls.length, 0);

  assert.equal(
    await capturePosthogEvent(deps, "email_sent", {
      subject: "hello there",
      recipient_count: 2,
      scheduled: true,
    }),
    true,
  );
  const props = propsOf(calls[0].body);
  assert.equal(props.subject, undefined);
  assert.equal(props.recipient_count, 2);
  assert.equal(props.scheduled, true);
});

test("batcher flushes on the timer to /batch/ with super properties", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  let timerFn: (() => void) | null = null;
  let timerMs = 0;
  const batcher = createPosthogBatcher(
    makeDeps(dir, calls, {
      setTimeoutFn: (fn, ms) => {
        timerFn = fn;
        timerMs = ms;
        return 1;
      },
      clearTimeoutFn: () => {
        timerFn = null;
      },
    }),
  );

  assert.equal(batcher.capture("feature_used", { feature: "snooze", subject: "hi" }), true);
  assert.equal(batcher.capture("view_switched", { from_view: "inbox", to_view: "feed" }), true);
  assert.equal(batcher.capture("not_a_real_event", {}), false);
  assert.equal(batcher.size(), 2);
  assert.equal(calls.length, 0);
  assert.equal(timerMs, 10_000);

  const fire = timerFn as (() => void) | null;
  assert.ok(fire);
  fire();
  assert.equal(await batcher.flush(), true); // joins the in-flight timer flush
  assert.equal(batcher.size(), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://us.i.posthog.com/batch/");
  const batch = batchOf(calls[0]);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].event, "feature_used");
  assert.equal(batch[0].distinct_id, "install-1");
  assert.equal(typeof batch[0].timestamp, "string");
  const props = propsOf(batch[0]);
  assert.equal(props.feature, "snooze");
  assert.equal(props.subject, undefined);
  assert.equal(props.environment, "development");
  assert.equal(props.version, "0.1.46");
  assert.equal(props.platform, "macos");
  assert.equal(props.os, "macOS");
  assert.equal(props.session_id, "session-test");
  assert.equal(propsOf(batch[1]).session_id, "session-test");
  await batcher.dispose();
});

test("batcher flushes immediately at the batch-size threshold", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const batcher = createPosthogBatcher(makeDeps(dir, calls, { maxBatchSize: 3 }));
  batcher.capture("feature_used", { feature: "a" });
  batcher.capture("feature_used", { feature: "b" });
  assert.equal(calls.length, 0);
  batcher.capture("feature_used", { feature: "c" });
  assert.equal(await batcher.flush(), true);
  assert.equal(calls.length, 1);
  assert.equal(batchOf(calls[0]).length, 3);
  await batcher.dispose();
});

test("batcher drops the oldest events beyond the max queue size", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const batcher = createPosthogBatcher(makeDeps(dir, calls, { maxQueueSize: 3 }));
  for (const feature of ["f1", "f2", "f3", "f4", "f5"]) {
    assert.equal(batcher.capture("feature_used", { feature }), true);
  }
  assert.equal(batcher.size(), 3);
  assert.equal(await batcher.flush(), true);
  assert.deepEqual(
    batchOf(calls[0]).map((entry) => propsOf(entry).feature),
    ["f3", "f4", "f5"],
  );
  await batcher.dispose();
});

test("batcher expands screen_viewed to $screen + $pageview companions", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const batcher = createPosthogBatcher(makeDeps(dir, calls));
  assert.equal(batcher.capture("screen_viewed", { screen: "mailbox_sent" }), true);
  assert.equal(batcher.size(), 3);
  assert.equal(await batcher.flush(), true);
  const batch = batchOf(calls[0]);
  assert.deepEqual(batch.map((e) => e.event), ["screen_viewed", "$screen", "$pageview"]);
  for (const entry of batch) {
    assert.equal(propsOf(entry).$session_id, "session-test");
    assert.equal(propsOf(entry).$process_person_profile, true);
  }
  assert.equal(propsOf(batch[1]).$screen_name, "mailbox_sent");
  assert.equal(propsOf(batch[2]).$pathname, "/mailbox_sent");
  await batcher.dispose();
});

test("batcher is inert when opted out and drops the queue on opt-out", async () => {
  const dir = telemetryDir(false);
  const calls: FetchCall[] = [];
  const batcher = createPosthogBatcher(makeDeps(dir, calls));
  assert.equal(batcher.capture("app_launched"), false);
  assert.equal(batcher.size(), 0);
  assert.equal(await batcher.flush(), true);
  assert.equal(calls.length, 0);

  setOptIn(dir, true);
  assert.equal(batcher.capture("app_launched"), true);
  assert.equal(batcher.size(), 4); // app_launched + $identify + $screen + $pageview
  setOptIn(dir, false); // opt out before the flush fires
  assert.equal(await batcher.flush(), false);
  assert.equal(batcher.size(), 0);
  assert.equal(calls.length, 0);
  await batcher.dispose();
});

test("batcher requeues on retryable failure; dispose flushes and closes", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  let failNext = true;
  const batcher = createPosthogBatcher(
    makeDeps(dir, calls, {
      fetchFn: (async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
        if (failNext) {
          failNext = false;
          return { ok: false, status: 503 };
        }
        return { ok: true, status: 200 };
      }) as unknown as typeof fetch,
    }),
  );
  batcher.capture("error_occurred", { error_type: "TypeError" });
  assert.equal(await batcher.flush(), false);
  assert.equal(batcher.size(), 2); // error_occurred + $exception, requeued not lost
  assert.equal(await batcher.flush(), true);
  assert.equal(batcher.size(), 0);
  assert.equal(calls.length, 2);

  batcher.capture("session_ended", { duration_s: 600 });
  assert.equal(await batcher.dispose(), true);
  assert.equal(calls.length, 3);
  assert.deepEqual(batchOf(calls[2]).map((e) => e.event), ["session_ended", "$pageleave"]);
  assert.equal(batcher.capture("app_launched"), false); // disposed
});

test("error_occurred emits $exception for Error Tracking, type only", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const batcher = createPosthogBatcher(makeDeps(dir, calls));
  batcher.capture("error_occurred", { error_type: "renderer-error" });
  assert.equal(await batcher.flush(), true);
  const batch = batchOf(calls[0]);
  assert.deepEqual(batch.map((e) => e.event), ["error_occurred", "$exception"]);
  const props = propsOf(batch[1]);
  assert.equal(props.$exception_fingerprint, "renderer-error");
  const list = props.$exception_list as Record<string, unknown>[];
  assert.equal(list[0].type, "renderer-error");
  assert.equal(list[0].value, "renderer-error"); // never the real message
  await batcher.dispose();
});

test("queue persists to disk and reloads; opt-out purges it", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const first = createPosthogBatcher(makeDeps(dir, calls));
  first.capture("feature_used", { feature: "todo" });
  assert.equal(fs.existsSync(path.join(dir, "posthog-queue.json")), true);
  // Simulate crash: new batcher, same dir, no flush from the first.
  const second = createPosthogBatcher(makeDeps(dir, calls));
  assert.equal(second.size(), 1);
  assert.equal(await second.flush(), true);
  assert.equal(batchOf(calls[0])[0].event, "feature_used");
  assert.equal(fs.existsSync(path.join(dir, "posthog-queue.json")), false);
  await second.dispose();

  const third = createPosthogBatcher(makeDeps(dir, calls));
  third.capture("feature_used", { feature: "snooze" });
  third.purge();
  assert.equal(third.size(), 0);
  assert.equal(fs.existsSync(path.join(dir, "posthog-queue.json")), false);
  purgePosthogQueue(dir); // idempotent
  await third.dispose();
});

test("session id rotates after 30 min inactivity", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  let nowMs = 1_700_000_000_000;
  const deps = makeDeps(dir, calls, { now: () => nowMs });
  delete (deps as Record<string, unknown>).sessionId;
  const batcher = createPosthogBatcher(deps);
  batcher.capture("feature_used", { feature: "todo" });
  nowMs += 31 * 60_000;
  batcher.capture("feature_used", { feature: "snooze" });
  assert.equal(await batcher.flush(), true);
  const batch = batchOf(calls[0]);
  assert.deepEqual(batch.map((e) => e.event), ["feature_used", "session_started", "feature_used"]);
  assert.notEqual(propsOf(batch[0]).$session_id, propsOf(batch[2]).$session_id);
  await batcher.dispose();
});

test("feature flags evaluate via /flags/?v=2, consent gated", async () => {
  const dir = telemetryDir(true);
  const calls: FetchCall[] = [];
  const deps = makeDeps(dir, calls, {
    fetchFn: (async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      return {
        ok: true,
        status: 200,
        json: async () => ({ featureFlags: { "new-nav": true }, featureFlagPayloads: {} }),
      };
    }) as unknown as typeof fetch,
  });
  const result = await fetchPosthogFeatureFlags(deps);
  assert.equal(result.flags["new-nav"], true);
  assert.equal(calls[0].url, "https://us.i.posthog.com/flags/?v=2");
  setOptIn(dir, false);
  assert.deepEqual((await fetchPosthogFeatureFlags(deps)).flags, {});
});
