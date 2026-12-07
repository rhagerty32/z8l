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

type Seen = { method: string; url: URL };

function draftsFake(pages: Record<string, unknown>, seen: Seen[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ method: init?.method ?? "GET", url });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    const key = url.searchParams.get("pageToken") ?? "first";
    return new Response(JSON.stringify(pages[key] ?? {}), { status: 200 });
  }) as typeof fetch;
}

test("listDrafts asks drafts.list for ids and message ids, 500 at a time", async () => {
  const seen: Seen[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: draftsFake(
      { first: { drafts: [{ id: "r1", message: { id: "m1", threadId: "t1" } }, { message: { id: "skip" } }], nextPageToken: "p2" } },
      seen,
    ),
  });
  const page = await client.listDrafts();
  assert.deepEqual(page.drafts, [{ id: "r1", messageId: "m1", threadId: "t1" }]);
  assert.equal(page.nextPageToken, "p2");
  assert.equal(seen[0]!.method, "GET");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/drafts");
  assert.equal(seen[0]!.url.searchParams.get("maxResults"), "500");
  assert.equal(seen[0]!.url.searchParams.get("fields"), "drafts(id,message(id,threadId)),nextPageToken");
});

test("draftIdForMessage pages until it finds the message, and stops there", async () => {
  const seen: Seen[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: draftsFake(
      {
        first: { drafts: [{ id: "r1", message: { id: "m1" } }], nextPageToken: "p2" },
        p2: { drafts: [{ id: "r2", message: { id: "m2" } }], nextPageToken: "p3" },
        p3: { drafts: [{ id: "r3", message: { id: "m3" } }] },
      },
      seen,
    ),
  });
  assert.equal(await client.draftIdForMessage("m2"), "r2");
  assert.deepEqual(
    seen.map((call) => call.url.searchParams.get("pageToken")),
    [null, "p2"],
  );
});

test("draftIdForMessage returns null when the draft is gone (already deleted elsewhere)", async () => {
  const seen: Seen[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: draftsFake({ first: { drafts: [{ id: "r1", message: { id: "m1" } }] } }, seen),
  });
  assert.equal(await client.draftIdForMessage("missing"), null);
  assert.equal(seen.length, 1);
});

test("an empty Drafts list (200 with no body) is no drafts", async () => {
  const client = new GmailAPIClient("token", { fetchImpl: async () => new Response("", { status: 200 }) });
  assert.deepEqual((await client.draftIdsForMessages(["m1"])).size, 0);
});

test("deleteDraft issues DELETE users/me/drafts/{id}", async () => {
  const seen: Seen[] = [];
  const client = new GmailAPIClient("token", { fetchImpl: draftsFake({}, seen) });
  await client.deleteDraft("r-9");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "DELETE");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/drafts/r-9");
});
