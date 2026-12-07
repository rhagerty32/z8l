import assert from "node:assert/strict";
import test from "node:test";
import { WEBHOOK_TEST_PROMPT, bearerHeader, postJsonWebhook, webhookSecretToken } from "./webhook.js";

const URL_OK = "https://api2.cursor.sh/automations/webhook/abc";

function mockFetch(status: number) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status };
  };
  return { fn, calls };
}

test("the Authorization header is Bearer, added once, whatever was pasted", () => {
  assert.equal(bearerHeader("crsr_abc"), "Bearer crsr_abc");
  assert.equal(bearerHeader("  Bearer crsr_abc "), "Bearer crsr_abc");
  assert.equal(bearerHeader("Authorization: Bearer crsr_abc"), "Bearer crsr_abc");
  assert.equal(bearerHeader('"Bearer Bearer crsr_abc"'), "Bearer crsr_abc");
  assert.equal(webhookSecretToken("crsr_abc"), "crsr_abc");
});

test("a send posts the thread and prompt with only an Authorization header for auth", async () => {
  const { fn, calls } = mockFetch(200);
  const result = await postJsonWebhook({ url: URL_OK, key: "crsr_abc", threadId: "t1", prompt: " hi " }, fn);
  assert.deepEqual(result, { ok: true, status: 200 });
  const headers = calls[0].init.headers as Record<string, string>;
  assert.deepEqual(Object.keys(headers).sort(), ["Authorization", "Content-Type"]);
  assert.equal(headers.Authorization, "Bearer crsr_abc");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { threadId: "t1", prompt: "hi" });
});

test("a test posts the fixed test message and needs no thread", async () => {
  const { fn, calls } = mockFetch(200);
  const result = await postJsonWebhook({ url: URL_OK, key: "crsr_abc", kind: "test" }, fn);
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.prompt, WEBHOOK_TEST_PROMPT);
  assert.equal(body.test, true);
  assert.equal("threadId" in body, false);
  assert.match(WEBHOOK_TEST_PROMPT, /test from z8l/);
  assert.match(WEBHOOK_TEST_PROMPT, /reply to me that it worked/);
});

test("test states: 401 bad key, 404 bad URL, 400 paused, 429, 5xx", async () => {
  const cases: [number, string][] = [
    [401, "auth"],
    [403, "auth"],
    [404, "not-found"],
    [400, "paused"],
    [429, "rate-limit"],
    [500, "server"],
    [503, "server"],
  ];
  for (const [status, failure] of cases) {
    const result = await postJsonWebhook({ url: URL_OK, key: "crsr_secret_value", kind: "test" }, mockFetch(status).fn);
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.equal(result.failure, failure);
    assert.equal(JSON.stringify(result).includes("crsr_secret_value"), false, "the key never appears in a result");
  }
  assert.match((await postJsonWebhook({ url: URL_OK, key: "k", kind: "test" }, mockFetch(401).fn)).error ?? "", /^401/);
  assert.match((await postJsonWebhook({ url: URL_OK, key: "k", kind: "test" }, mockFetch(404).fn)).error ?? "", /^404/);
});

test("network errors and timeouts are told apart", async () => {
  const down = await postJsonWebhook({ url: URL_OK, key: "k", kind: "test" }, async () => {
    throw new TypeError("fetch failed");
  });
  assert.equal(down.failure, "network");
  assert.equal(down.status, undefined);
  const slow = await postJsonWebhook({ url: URL_OK, key: "k", kind: "test" }, async () => {
    const error = new Error("aborted");
    error.name = "AbortError";
    throw error;
  });
  assert.equal(slow.failure, "timeout");
});

test("bad input never reaches the network", async () => {
  const { fn, calls } = mockFetch(200);
  assert.equal((await postJsonWebhook({ url: "nope", key: "k", kind: "test" }, fn)).failure, "invalid");
  assert.equal((await postJsonWebhook({ url: "ftp://x.test/a", key: "k", kind: "test" }, fn)).failure, "invalid");
  assert.equal((await postJsonWebhook({ url: "https://u:p@x.test/a", key: "k", kind: "test" }, fn)).failure, "invalid");
  assert.equal((await postJsonWebhook({ url: URL_OK, key: "  ", kind: "test" }, fn)).error, "Key is missing.");
  assert.equal((await postJsonWebhook({ url: URL_OK, key: "k", threadId: "", prompt: "x" }, fn)).failure, "invalid");
  assert.equal((await postJsonWebhook({ url: URL_OK, key: "k", threadId: "t", prompt: " " }, fn)).failure, "invalid");
  assert.equal(calls.length, 0);
});
