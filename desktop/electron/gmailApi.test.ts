import assert from "node:assert/strict";
import test from "node:test";
import {
  GmailAPIClient,
  GmailAPIError,
  formatGmailQuotaWait,
  gmailRetryBackoffMs,
  isGmailQuotaStatus,
  isGmailQuotaWaitMessage,
  shouldRetryGmailRequest,
} from "./gmailApi.js";

test("an empty 200 from a field-masked thread list is an empty page", async () => {
  const client = new GmailAPIClient("token", {
    fetchImpl: async () => new Response("", { status: 200 }),
  });
  const page = await client.threadPage({ labelIds: ["DRAFT"], maxResults: 5 });
  assert.deepEqual(page.ids, []);
  assert.equal(page.nextPageToken, undefined);
});

test("isGmailQuotaStatus recognizes quota 403 reasons", () => {
  assert.equal(
    isGmailQuotaStatus(403, {
      message: "Quota exceeded for quota metric 'Total Query Cost'",
      reason: "quotaExceeded",
    }),
    true,
  );
  assert.equal(
    isGmailQuotaStatus(403, {
      message: "User-rate limit exceeded.",
      reason: "userRateLimitExceeded",
    }),
    true,
  );
  assert.equal(isGmailQuotaStatus(429, { message: "Too many requests" }), true);
});

test("isGmailQuotaStatus rejects permission 403s", () => {
  assert.equal(
    isGmailQuotaStatus(403, {
      message: "Insufficient Permission",
      reason: "insufficientPermissions",
    }),
    false,
  );
});

test("shouldRetryGmailRequest retries quota 403s with backoff but never permission 403s", () => {
  const quota = {
    message: "Quota exceeded for quota metric 'Total Query Cost'",
    reason: "quotaExceeded",
  };
  assert.equal(shouldRetryGmailRequest(403, quota, 0), true);
  assert.equal(shouldRetryGmailRequest(403, quota, 4), false);
  assert.equal(shouldRetryGmailRequest(403, { message: "User-rate limit exceeded", reason: "userRateLimitExceeded" }, 1), true);

  const denied = { message: "Insufficient Permission", reason: "insufficientPermissions" };
  assert.equal(shouldRetryGmailRequest(403, denied, 0), false);
});

test("formatGmailQuotaWait uses seconds under 90s and minutes after", () => {
  assert.match(formatGmailQuotaWait(45_000), /Wait 45 seconds/);
  assert.match(formatGmailQuotaWait(120_000), /Wait about 2 minutes/);
});

test("isGmailQuotaWaitMessage matches pause copy and ignores other auth errors", () => {
  assert.equal(isGmailQuotaWaitMessage(formatGmailQuotaWait(240_000)), true);
  assert.equal(isGmailQuotaWaitMessage("Google sign-in needs the Electron app."), false);
  assert.equal(isGmailQuotaWaitMessage(null), false);
});

test("shouldRetryGmailRequest keeps 429/503 retry behavior", () => {
  assert.equal(shouldRetryGmailRequest(429, { message: "rate" }, 0), true);
  assert.equal(shouldRetryGmailRequest(503, { message: "unavailable" }, 2), true);
  assert.equal(shouldRetryGmailRequest(429, { message: "rate" }, 0, 15_000), true);
  assert.equal(shouldRetryGmailRequest(429, { message: "rate" }, 0, 90_000), false);
});

test("gmailRetryBackoffMs grows exponentially and honors Retry-After", () => {
  const withHeader = gmailRetryBackoffMs(1, 5000);
  assert.ok(withHeader >= 5000 && withHeader <= 5600);
  const first = gmailRetryBackoffMs(1);
  const second = gmailRetryBackoffMs(2);
  assert.ok(first >= 1000 && first < 2000);
  assert.ok(second >= 2000 && second < 3000);
});

test("GmailAPIError.isQuotaExceeded matches classification helpers", () => {
  const quota = new GmailAPIError(403, "Quota exceeded for quota metric", {
    reason: "quotaExceeded",
  });
  assert.equal(quota.isQuotaExceeded, true);

  const denied = new GmailAPIError(403, "Insufficient Permission", {
    reason: "insufficientPermissions",
  });
  assert.equal(denied.isQuotaExceeded, false);
});
