import assert from "node:assert/strict";
import test from "node:test";

const memory = new Map<string, string>();
const session = new Map<string, string>();

function installStorage(target: "localStorage" | "sessionStorage", store: Map<string, string>) {
  try {
    Object.defineProperty(globalThis, target, {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });
  } catch {
    // Another suite already installed a storage mock.
  }
}

installStorage("localStorage", memory);
installStorage("sessionStorage", session);

const {
  POSTHOG_DEFAULT_HOST,
  POSTHOG_DEFAULT_KEY,
  POSTHOG_OPT_OUT_KEY,
  SESSION_REPLAY_SAMPLE_RATE,
  resolvePosthogConfig,
  scrubAnalyticsValue,
  scrubCaptureEvent,
  sanitizeAnalyticsUrl,
  shouldSampleSessionReplay,
  readPosthogOptOut,
  writePosthogOptOut,
  getOrCreateDistinctId,
  buildPosthogInitOptions,
  createPosthogRuntime,
} = await import("./posthog.ts");

function resetStores() {
  memory.clear();
  session.clear();
}

type FakeClient = {
  inits: unknown[];
  captures: { event: string; properties?: Record<string, unknown> }[];
  identifies: unknown[];
  exceptions: unknown[];
  optedIn: number;
  optedOut: number;
  recordingStarted: number;
  recordingStopped: number;
  registered: Record<string, unknown>[];
  init: (key: string, options: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>) => void;
  identify: (id: string) => void;
  captureException: (error: unknown, properties?: Record<string, unknown>) => void;
  opt_in_capturing: () => void;
  opt_out_capturing: () => void;
  startSessionRecording: () => void;
  stopSessionRecording: () => void;
  register: (props: Record<string, unknown>) => void;
};

function fakeClient(): FakeClient {
  const client: FakeClient = {
    inits: [],
    captures: [],
    identifies: [],
    exceptions: [],
    optedIn: 0,
    optedOut: 0,
    recordingStarted: 0,
    recordingStopped: 0,
    registered: [],
    init(key, options) {
      client.inits.push({ key, options });
    },
    capture(event, properties) {
      client.captures.push({ event, properties });
    },
    identify(id) {
      client.identifies.push(id);
    },
    captureException(error, properties) {
      client.exceptions.push({ error, properties });
    },
    opt_in_capturing() {
      client.optedIn += 1;
    },
    opt_out_capturing() {
      client.optedOut += 1;
    },
    startSessionRecording() {
      client.recordingStarted += 1;
    },
    stopSessionRecording() {
      client.recordingStopped += 1;
    },
    register(props) {
      client.registered.push(props);
    },
  };
  return client;
}

test("config uses US Cloud defaults and honors env overrides", () => {
  const defaults = resolvePosthogConfig({});
  assert.equal(defaults.host, POSTHOG_DEFAULT_HOST);
  assert.equal(defaults.key, POSTHOG_DEFAULT_KEY);
  assert.equal(defaults.host, "https://us.i.posthog.com");
  assert.equal(defaults.key, "phc_nfaGiYo5SofrCxHSAW7GzCDFESBn2RLiPccBmDziSW3C");

  const overridden = resolvePosthogConfig({
    VITE_POSTHOG_HOST: "https://eu.i.posthog.com",
    VITE_POSTHOG_KEY: "phc_override_key",
  });
  assert.equal(overridden.host, "https://eu.i.posthog.com");
  assert.equal(overridden.key, "phc_override_key");

  const blank = resolvePosthogConfig({ VITE_POSTHOG_HOST: "  ", VITE_POSTHOG_KEY: "" });
  assert.equal(blank.host, POSTHOG_DEFAULT_HOST);
  assert.equal(blank.key, POSTHOG_DEFAULT_KEY);
});

test("PII scrubber redacts emails and drops mail payload keys", () => {
  const scrubbed = scrubAnalyticsValue({
    subject: "Lunch with Pat",
    body: "secret mail body",
    html: "<p>hi</p>",
    text: "plain",
    snippet: "preview",
    from: "pat@example.com",
    to: "me@z8l.email",
    cc: "cc@example.com",
    bcc: "bcc@example.com",
    email: "user@example.com",
    address: "1 Main St",
    token: "ya29.secret",
    authorization: "Bearer abc",
    duration_ms: 42,
    source: "inbox",
    note: "Write to alex@company.org about the invoice",
    nested: { message: "failed for sam@mail.test", keep: true },
  }) as Record<string, unknown>;

  for (const key of [
    "subject",
    "body",
    "html",
    "text",
    "snippet",
    "from",
    "to",
    "cc",
    "bcc",
    "email",
    "address",
    "token",
    "authorization",
  ]) {
    assert.equal(key in scrubbed, false, key);
  }
  assert.equal(scrubbed.duration_ms, 42);
  assert.equal(scrubbed.source, "inbox");
  assert.equal(scrubbed.note, "Write to [redacted-email] about the invoice");
  assert.deepEqual(scrubbed.nested, { message: "failed for [redacted-email]", keep: true });
});

test("before_send scrubber sanitizes URLs and exception messages", () => {
  const event = scrubCaptureEvent({
    event: "$exception",
    properties: {
      $current_url: "file:///app/index.html?thread=abc123&q=from:pat@example.com#inbox",
      $pathname: "/thread/18f0aa11bb22cc33",
      $exception_message: "Cannot open thread for jane.doe@example.com",
      $exception_list: [{ type: "Error", value: "token leak for bob@example.com" }],
      subject: "Should disappear",
    },
  });
  assert.ok(event);
  const props = event.properties ?? {};
  assert.equal(props.$current_url, "thread");
  assert.equal(props.$pathname, "thread");
  assert.equal(props.$exception_message, "Cannot open thread for [redacted-email]");
  assert.equal("subject" in props, false);
  const list = props.$exception_list as { value: string }[];
  assert.equal(list[0]?.value, "token leak for [redacted-email]");
});

test("sanitizeAnalyticsUrl maps raw locations to clean route names", () => {
  assert.equal(sanitizeAnalyticsUrl("file:///Applications/z8l.app/Contents/Resources/app.asar/dist/index.html"), "inbox");
  assert.equal(sanitizeAnalyticsUrl("http://localhost:5173/?settings=1"), "settings");
  assert.equal(sanitizeAnalyticsUrl("z8l://thread/abc?id=1"), "thread");
  assert.equal(sanitizeAnalyticsUrl("/search?q=secret"), "search");
});

test("session replay samples 10% of sessions from a deterministic roll", () => {
  assert.equal(SESSION_REPLAY_SAMPLE_RATE, 0.1);
  assert.equal(shouldSampleSessionReplay(0), true);
  assert.equal(shouldSampleSessionReplay(0.099), true);
  assert.equal(shouldSampleSessionReplay(0.1), false);
  assert.equal(shouldSampleSessionReplay(0.9), false);
});

test("opt-out defaults on, persists, and blocks init plus capture", async () => {
  resetStores();
  assert.equal(readPosthogOptOut(), true);

  const client = fakeClient();
  const runtime = createPosthogRuntime({
    load: async () => client,
    random: () => 0.01,
    now: () => 1_000,
    appVersion: "0.1.46",
  });

  const started = await runtime.init();
  assert.equal(started, false);
  assert.equal(client.inits.length, 0);

  runtime.capture("app_opened", { cold_start_ms: 12, email: "hidden@example.com" });
  assert.equal(client.captures.length, 0);

  writePosthogOptOut(false);
  assert.equal(readPosthogOptOut(), false);
  assert.equal(localStorage.getItem(POSTHOG_OPT_OUT_KEY), "false");
});

test("opt-in init uses privacy flags, anonymous id, and 10% replay", async () => {
  resetStores();
  writePosthogOptOut(false);
  const client = fakeClient();
  const runtime = createPosthogRuntime({
    load: async () => client,
    random: () => 0.05,
    now: () => 2_000,
    appVersion: "0.1.46",
  });

  assert.equal(await runtime.init(), true);
  assert.equal(client.inits.length, 1);
  const init = client.inits[0] as { key: string; options: Record<string, unknown> };
  assert.equal(init.key, POSTHOG_DEFAULT_KEY);
  const options = init.options;
  assert.equal(options.api_host, POSTHOG_DEFAULT_HOST);
  assert.equal(options.autocapture, false);
  assert.equal(options.capture_pageview, false);
  assert.equal(options.capture_pageleave, false);
  assert.equal(options.disable_session_recording, true);
  assert.equal(options.capture_exceptions, true);
  assert.equal(options.capture_performance, true);
  assert.equal(options.disable_external_dependency_loading, true);
  assert.deepEqual(options.session_recording, {
    maskAllInputs: true,
    maskTextSelector: "*",
    blockClass: "ph-no-capture",
    maskTextClass: "ph-mask",
  });
  assert.equal(typeof options.before_send, "function");

  const distinctId = getOrCreateDistinctId();
  assert.match(distinctId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(getOrCreateDistinctId(), distinctId);
  assert.equal(client.identifies.length, 0);
  assert.equal(client.recordingStarted, 1);

  runtime.capture("mail_sent", { subject: "nope", duration_ms: 9 });
  assert.equal(client.captures.length, 1);
  assert.equal(client.captures[0]?.event, "mail_sent");
  assert.equal(client.captures[0]?.properties?.platform, "mac");
  assert.equal(client.captures[0]?.properties?.app_version, "0.1.46");
  assert.equal(client.captures[0]?.properties?.duration_ms, 9);
  assert.equal("subject" in (client.captures[0]?.properties ?? {}), false);
});

test("sessions outside the 10% sample do not start replay until an error", async () => {
  resetStores();
  writePosthogOptOut(false);
  const client = fakeClient();
  const runtime = createPosthogRuntime({
    load: async () => client,
    random: () => 0.5,
    now: () => 3_000,
    appVersion: "0.1.46",
  });
  assert.equal(await runtime.init(), true);
  assert.equal(client.recordingStarted, 0);

  runtime.captureException(new Error("boom for pat@example.com"));
  assert.equal(client.recordingStarted, 1);
  assert.equal(client.exceptions.length, 1);
  const captured = client.exceptions[0] as { error: Error };
  assert.equal(captured.error.message, "boom for [redacted-email]");
});

test("turning the toggle off stops capture and recording immediately", async () => {
  resetStores();
  writePosthogOptOut(false);
  const client = fakeClient();
  const runtime = createPosthogRuntime({
    load: async () => client,
    random: () => 0.01,
    now: () => 4_000,
    appVersion: "0.1.46",
  });
  await runtime.init();
  runtime.capture("screen_viewed", { screen: "inbox" });
  assert.equal(client.captures.length, 1);

  await runtime.setCapturing(false);
  assert.equal(readPosthogOptOut(), true);
  assert.equal(client.optedOut, 1);
  assert.equal(client.recordingStopped >= 1, true);
  runtime.capture("mail_archived");
  assert.equal(client.captures.length, 1);

  await runtime.setCapturing(true);
  assert.equal(readPosthogOptOut(), false);
  assert.equal(client.optedIn >= 1, true);
  runtime.capture("mail_snoozed");
  assert.equal(client.captures.length, 2);
});

test("init options helper matches the privacy contract", () => {
  const options = buildPosthogInitOptions({
    host: POSTHOG_DEFAULT_HOST,
    distinctId: "11111111-1111-4111-8111-111111111111",
  });
  assert.equal(options.bootstrap?.distinctID, "11111111-1111-4111-8111-111111111111");
  assert.equal(options.persistence, "localStorage");
  assert.equal(options.autocapture, false);
});
