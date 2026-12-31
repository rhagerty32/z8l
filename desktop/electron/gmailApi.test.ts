import assert from "node:assert/strict";
import test from "node:test";
import {
  GmailAPIClient,
  GmailAPIError,
  formatGmailQuotaWait,
  gmailRetryBackoffMs,
  isGmailQuotaStatus,
  isGmailQuotaWaitMessage,
  normalizeGmailLabelColor,
  normalizeLabelName,
  parseGmailLabelsList,
  queryNeedsSpamTrash,
  shouldRetryGmailRequest,
} from "./gmailApi.js";
import { GmailLimiter } from "./gmailQuota.js";

test("an empty 200 from a field-masked message list is an empty page", async () => {
  const client = new GmailAPIClient("token", {
    fetchImpl: async () => new Response("", { status: 200 }),
  });
  const page = await client.messageThreadPage({ labelIds: ["DRAFT"], maxResults: 5 });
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

test("account unread asks Gmail for UNREAD, SPAM, and TRASH thread counts", async () => {
  const paths: string[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      const url = input instanceof URL ? input : new URL(String(input));
      paths.push(url.pathname);
      assert.equal(url.searchParams.get("fields"), "threadsUnread,threadsTotal,messagesUnread");
      const counts: Record<string, number> = {
        "/gmail/v1/users/me/labels/UNREAD": 40,
        "/gmail/v1/users/me/labels/SPAM": 6,
        "/gmail/v1/users/me/labels/TRASH": 2,
      };
      return new Response(JSON.stringify({ threadsUnread: counts[url.pathname] ?? 0, messagesUnread: 0 }), {
        status: 200,
      });
    },
  });
  assert.equal(await client.accountUnread(), 32);
  assert.deepEqual(paths.sort(), [
    "/gmail/v1/users/me/labels/SPAM",
    "/gmail/v1/users/me/labels/TRASH",
    "/gmail/v1/users/me/labels/UNREAD",
  ]);
});

test("createUserLabel posts the name and returns Gmail's id", async () => {
  const seen: { method: string; url: URL; body?: string }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input, init) => {
      const url = input instanceof URL ? input : new URL(String(input));
      seen.push({ method: init?.method ?? "GET", url, body: typeof init?.body === "string" ? init.body : undefined });
      return new Response(
        JSON.stringify({ id: "Label_90", name: "New label", type: "user" }),
        { status: 200 },
      );
    },
  });
  const created = await client.createUserLabel("New label");
  assert.equal(created.id, "Label_90");
  assert.equal(created.name, "New label");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "POST");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/labels");
  assert.deepEqual(JSON.parse(seen[0]!.body!), {
    name: "New label",
    labelListVisibility: "labelShow",
    messageListVisibility: "show",
  });
  await assert.rejects(() => client.createUserLabel("  "), (error: unknown) => {
    assert.ok(error instanceof GmailAPIError);
    assert.equal(error.status, 0);
    return true;
  });
  assert.equal(seen.length, 1);
});

test("updateUserLabel patches the label name", async () => {
  const seen: { method: string; url: URL; body?: string }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input, init) => {
      const url = input instanceof URL ? input : new URL(String(input));
      seen.push({ method: init?.method ?? "GET", url, body: typeof init?.body === "string" ? init.body : undefined });
      return new Response(JSON.stringify({ id: "Label_22", name: "Notes" }), { status: 200 });
    },
  });
  await client.updateUserLabel("Label_22", "Notes");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "PATCH");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/labels/Label_22");
  assert.deepEqual(JSON.parse(seen[0]!.body!), { name: "Notes" });
});

test("deleteUserLabel issues DELETE users/me/labels/{id}", async () => {
  const seen: { method: string; url: URL }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input, init) => {
      const url = input instanceof URL ? input : new URL(String(input));
      seen.push({ method: init?.method ?? "GET", url });
      return new Response(null, { status: 204 });
    },
  });
  await client.deleteUserLabel("Label_22");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "DELETE");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/labels/Label_22");
  await assert.rejects(() => client.deleteUserLabel("INBOX"), (error: unknown) => {
    assert.ok(error instanceof GmailAPIError);
    assert.equal(error.status, 0);
    return true;
  });
  assert.equal(seen.length, 1);
});

test("deleteDraft issues DELETE users/me/drafts/{id}", async () => {
  const seen: Seen[] = [];
  const client = new GmailAPIClient("token", { fetchImpl: draftsFake({}, seen) });
  await client.deleteDraft("r-9");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "DELETE");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/drafts/r-9");
});

test("mark-read filters list, create, and delete on settings/filters", async () => {
  const seen: { method: string; url: URL; body?: string }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      seen.push({ method: init?.method ?? "GET", url, body: typeof init?.body === "string" ? init.body : undefined });
      if ((init?.method ?? "GET") === "GET") {
        return new Response(
          JSON.stringify({
            filter: [{ id: "f1", criteria: { query: "category:promotions" }, action: { removeLabelIds: ["UNREAD"] } }],
          }),
          { status: 200 },
        );
      }
      if (init?.method === "POST") return new Response(JSON.stringify({ id: "f2" }), { status: 200 });
      return new Response(null, { status: 204 });
    },
  });
  const listed = await client.listFilters();
  assert.equal(listed[0]?.id, "f1");
  await client.createFilter("category:social");
  await client.deleteFilter("f 1");
  assert.equal(seen[0]!.url.pathname, "/gmail/v1/users/me/settings/filters");
  assert.equal(seen[0]!.url.searchParams.get("fields"), "filter(id,criteria,action)");
  assert.equal(seen[0]!.url.searchParams.get("pageToken"), null);
  assert.equal(seen[1]!.method, "POST");
  assert.deepEqual(JSON.parse(seen[1]!.body!), {
    criteria: { query: "category:social" },
    action: { removeLabelIds: ["UNREAD"] },
  });
  assert.equal(seen[2]!.method, "DELETE");
  assert.equal(seen[2]!.url.pathname, "/gmail/v1/users/me/settings/filters/f%201");
});

test("forwardingAddresses.list reads users/me/settings/forwardingAddresses", async () => {
  const seen: URL[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      seen.push(new URL(String(input)));
      return new Response(
        JSON.stringify({
          forwardingAddresses: [
            { forwardingEmail: "receipts@acme.co", verificationStatus: "accepted" },
            { forwardingEmail: "pending@acme.co", verificationStatus: "pending" },
          ],
        }),
        { status: 200 },
      );
    },
  });
  const rows = await client.listForwardingAddresses();
  assert.equal(seen[0]!.pathname, "/gmail/v1/users/me/settings/forwardingAddresses");
  assert.equal(rows[0]?.forwardingEmail, "receipts@acme.co");
  assert.equal(rows[1]?.verificationStatus, "pending");
});

test("a settings 403 with ACCESS_TOKEN_SCOPE_INSUFFICIENT keeps that reason", async () => {
  const client = new GmailAPIClient("token", {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "Request had insufficient authentication scopes.",
            status: "PERMISSION_DENIED",
            details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
          },
        }),
        { status: 403 },
      ),
  });
  await assert.rejects(() => client.listFilters(), (error: unknown) => {
    assert.ok(error instanceof GmailAPIError);
    assert.equal(error.status, 403);
    assert.equal(error.reason, "ACCESS_TOKEN_SCOPE_INSUFFICIENT");
    return true;
  });
});

test("queryNeedsSpamTrash is true for in:trash, in:spam, and in:anywhere", () => {
  assert.equal(queryNeedsSpamTrash("in:trash hello"), true);
  assert.equal(queryNeedsSpamTrash("in:spam"), true);
  assert.equal(queryNeedsSpamTrash("newer_than:90d in:anywhere"), true);
  assert.equal(queryNeedsSpamTrash("invoice"), false);
  assert.equal(queryNeedsSpamTrash("in:inbox"), false);
  assert.equal(queryNeedsSpamTrash(undefined), false);
});

test("messageThreadPage sends includeSpamTrash for trash/spam/anywhere labels and queries, and when asked", async () => {
  const seen: URL[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      seen.push(new URL(String(input)));
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    },
  });
  await client.messageThreadPage({ query: "invoice" });
  assert.equal(seen[0]!.searchParams.get("includeSpamTrash"), null);
  await client.messageThreadPage({ query: "invoice", includeSpamTrash: true });
  assert.equal(seen[1]!.searchParams.get("includeSpamTrash"), "true");
  await client.messageThreadPage({ query: "in:trash invoice" });
  assert.equal(seen[2]!.searchParams.get("includeSpamTrash"), "true");
  await client.messageThreadPage({ query: "in:anywhere", maxResults: 10 });
  assert.equal(seen[3]!.searchParams.get("includeSpamTrash"), "true");
  await client.messageThreadPage({ labelIds: ["INBOX"], maxResults: 10 });
  assert.equal(seen[4]!.searchParams.get("includeSpamTrash"), null);
  // A negated query does not ask for spam/trash.
  await client.messageThreadPage({ query: "-in:spam -in:trash", maxResults: 10 });
  assert.equal(seen[5]!.searchParams.get("includeSpamTrash"), null);
  // Explicit SPAM/TRASH labels do, or Gmail omits that mail entirely.
  await client.messageThreadPage({ labelIds: ["TRASH"], maxResults: 10 });
  assert.equal(seen[6]!.searchParams.get("includeSpamTrash"), "true");
  await client.messageThreadPage({ labelIds: ["SPAM"], maxResults: 10 });
  assert.equal(seen[7]!.searchParams.get("includeSpamTrash"), "true");
  // An explicit false wins over the label heuristic.
  await client.messageThreadPage({ labelIds: ["TRASH"], maxResults: 10, includeSpamTrash: false });
  assert.equal(seen[8]!.searchParams.get("includeSpamTrash"), null);
  for (const url of seen) assert.ok(url.pathname.endsWith("/users/me/messages"), url.pathname);
});

test("messageThreadPage passes labelIds and query through together", async () => {
  const seen: URL[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      seen.push(new URL(String(input)));
      return new Response(JSON.stringify({ messages: [{ id: "m1", threadId: "t1" }] }), { status: 200 });
    },
  });
  const page = await client.messageThreadPage({ labelIds: ["INBOX", "CATEGORY_SOCIAL"], query: "is:unread", maxResults: 50, pageToken: "tok" });
  assert.deepEqual(page.ids, ["t1"]);
  assert.deepEqual(seen[0]!.searchParams.getAll("labelIds"), ["INBOX", "CATEGORY_SOCIAL"]);
  assert.equal(seen[0]!.searchParams.get("q"), "is:unread");
  assert.equal(seen[0]!.searchParams.get("maxResults"), "50");
  assert.equal(seen[0]!.searchParams.get("pageToken"), "tok");
});

test("messageThreadPage with minThreads walks pages until the thread target is filled", async () => {
  const seen: URL[] = [];
  const pages: Record<string, unknown> = {
    "": {
      // Three messages, two threads: collapse leaves the page short.
      messages: [
        { id: "m1", threadId: "t1" },
        { id: "m2", threadId: "t1" },
        { id: "m3", threadId: "t2" },
      ],
      nextPageToken: "p2",
    },
    p2: {
      // t1 again through an older message, plus two new threads.
      messages: [
        { id: "m0", threadId: "t1" },
        { id: "m4", threadId: "t3" },
        { id: "m5", threadId: "t4" },
      ],
      nextPageToken: "p3",
    },
  };
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      seen.push(url);
      return new Response(JSON.stringify(pages[url.searchParams.get("pageToken") ?? ""]), { status: 200 });
    },
  });
  const page = await client.messageThreadPage({ labelIds: ["INBOX"], maxResults: 3, minThreads: 3 });
  assert.deepEqual(page.ids, ["t1", "t2", "t3", "t4"], "filled past the target, never truncated, no repeats");
  assert.equal(page.nextPageToken, "p3", "token sits after the last message consumed");
  assert.equal(seen.length, 2);
  assert.equal(seen[1]!.searchParams.get("pageToken"), "p2");
  assert.deepEqual(seen[1]!.searchParams.getAll("labelIds"), ["INBOX"], "fill pages keep the same list scope");
});

test("messageThreadPage fill stops when Gmail runs out or the page cap is hit", async () => {
  const exhausted = new GmailAPIClient("token", {
    fetchImpl: async () =>
      new Response(JSON.stringify({ messages: [{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t1" }] }), { status: 200 }),
  });
  const done = await exhausted.messageThreadPage({ labelIds: ["INBOX"], maxResults: 50, minThreads: 50 });
  assert.deepEqual(done.ids, ["t1"]);
  assert.equal(done.nextPageToken, undefined);

  let calls = 0;
  const chatty = new GmailAPIClient("token", {
    fetchImpl: async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ messages: [{ id: `m${calls}`, threadId: "t1" }], nextPageToken: `p${calls}` }),
        { status: 200 },
      );
    },
  });
  const capped = await chatty.messageThreadPage({ labelIds: ["INBOX"], maxResults: 50, minThreads: 50 });
  assert.deepEqual(capped.ids, ["t1"]);
  assert.equal(calls, 4, "one chatty thread cannot turn a list page into an unbounded scan");
  assert.equal(capped.nextPageToken, "p4", "the caller can resume from the returned token");
});

test("messageThreadPage without minThreads is exactly one request", async () => {
  let calls = 0;
  const client = new GmailAPIClient("token", {
    fetchImpl: async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ messages: [{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t1" }], nextPageToken: "p2" }),
        { status: 200 },
      );
    },
  });
  const page = await client.messageThreadPage({ query: "in:sent", maxResults: 30 });
  assert.deepEqual(page.ids, ["t1"]);
  assert.equal(page.nextPageToken, "p2");
  assert.equal(calls, 1);
});

test("the limiter slot is held until the Gmail body has been read", async () => {
  const limiter = new GmailLimiter({ maxConcurrent: 1, burst: 10_000, ratePerSec: 10_000, interactiveReserve: 0 });
  let fetches = 0;
  let finishFirst!: () => void;
  const fetchImpl = (async () => {
    fetches += 1;
    if (fetches > 1) return new Response(JSON.stringify({ emailAddress: "b@example.test" }), { status: 200 });
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    finishFirst = () => {
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ emailAddress: "a@example.test" })));
      controller.close();
    };
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  const client = new GmailAPIClient("token", { fetchImpl, limiter });
  const first = client.profile();
  // Headers for the first call have landed; its body has not.
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fetches, 1);
  const second = client.profile();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fetches, 1, "second call must wait for the first body, not just its headers");
  finishFirst();
  assert.equal((await first).emailAddress, "a@example.test");
  assert.equal((await second).emailAddress, "b@example.test");
  assert.equal(fetches, 2);
});

test("dailyLimitExceeded is quota, and is not retried inline", async () => {
  const { isDailyLimitFailure } = await import("./gmailQuota.js");
  const daily = { message: "Daily Limit Exceeded", reason: "dailyLimitExceeded" };
  assert.equal(isGmailQuotaStatus(403, daily), true);
  assert.equal(isDailyLimitFailure(daily), true);
  assert.equal(shouldRetryGmailRequest(403, daily, 0), false);
  assert.equal(new GmailAPIError(403, daily.message, { reason: daily.reason }).isQuotaExceeded, true);
});

test("listMatchingMessages sends includeSpamTrash for spam/trash sweeps", async () => {
  const seen: URL[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      seen.push(new URL(String(input)));
      return new Response(JSON.stringify({ messages: [{ id: "m1", threadId: "t1" }] }), { status: 200 });
    },
  });
  await client.listMatchingMessages("is:unread in:spam");
  assert.equal(seen[0]!.searchParams.get("includeSpamTrash"), "true");
  await client.listMatchingMessages("is:unread in:inbox");
  assert.equal(seen[1]!.searchParams.get("includeSpamTrash"), null);
});

test("queryNeedsSpamTrash sees brace forms and ignores negations", () => {
  assert.equal(queryNeedsSpamTrash("{in:spam in:trash}"), true);
  assert.equal(queryNeedsSpamTrash("(in:spam OR in:inbox)"), true);
  assert.equal(queryNeedsSpamTrash("is:unread -in:spam -in:trash"), false);
});

test("an empty 200 thread/profile/history is malformed, retried once, then thrown", async () => {
  let calls = 0;
  const client = new GmailAPIClient("token", {
    fetchImpl: async () => {
      calls += 1;
      return new Response("", { status: 200 });
    },
  });
  await assert.rejects(() => client.thread("t1", "metadata"), /malformed response/);
  assert.equal(calls, 2, "one retry for a glitchy empty 200");
  await assert.rejects(() => client.profile(), /malformed response/);
  await assert.rejects(() => client.history("100"), /malformed response/);
});

test("a glitchy first response that recovers on retry succeeds", async () => {
  let calls = 0;
  const client = new GmailAPIClient("token", {
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response("not json", { status: 200 });
      return new Response(JSON.stringify({ id: "t1", messages: [{ id: "m1" }] }), { status: 200 });
    },
  });
  const thread = await client.thread("t1", "metadata");
  assert.equal(thread.id, "t1");
  assert.equal(calls, 2);
});

test("history cursor is the max id seen, never the last page alone", async () => {
  const pages = [
    { history: [{ id: "150" }], historyId: "200", nextPageToken: "p2" },
    { history: [{ id: "180" }], historyId: "190" },
  ];
  let index = 0;
  const client = new GmailAPIClient("token", {
    fetchImpl: async () => new Response(JSON.stringify(pages[index++]), { status: 200 }),
  });
  const result = await client.history("100");
  assert.equal(result.historyId, "200");
  assert.equal(result.records.length, 2);
});

test("stale page token detection covers page_token and pageToken forms", async () => {
  const { isStalePageTokenError, maxHistoryId } = await import("./gmailApi.js");
  assert.equal(isStalePageTokenError(new GmailAPIError(400, "Invalid page token")), true);
  assert.equal(isStalePageTokenError(new GmailAPIError(400, "Invalid value for page_token")), true);
  assert.equal(isStalePageTokenError(new GmailAPIError(400, "pageToken is invalid")), true);
  assert.equal(isStalePageTokenError(new GmailAPIError(400, "Invalid label")), false);
  assert.equal(isStalePageTokenError(new GmailAPIError(403, "Invalid page token")), false);
  assert.equal(maxHistoryId("100", undefined, "99", "1000", "x"), "1000");
});

test("label colors normalize to Gmail's allowed palette", () => {
  assert.deepEqual(normalizeGmailLabelColor({ backgroundColor: "#149e5e", textColor: "#FFFFFF" }), {
    backgroundColor: "#149e60",
    textColor: "#ffffff",
  });
  assert.equal(normalizeGmailLabelColor({ backgroundColor: "#123456", textColor: "#ffffff" }), null);
  assert.equal(normalizeGmailLabelColor(null), null);
});

test("createUserLabel drops an invalid stored color instead of failing", async () => {
  const seen: { body?: string }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (_input, init) => {
      seen.push({ body: typeof init?.body === "string" ? init.body : undefined });
      return new Response(JSON.stringify({ id: "Label_91", name: "Clients / EPGS", type: "user" }), { status: 200 });
    },
  });
  const created = await client.createUserLabel(" Clients / EPGS ", {
    backgroundColor: "#149e5e",
    textColor: "#ffffff",
  });
  assert.equal(created.name, "Clients / EPGS");
  assert.deepEqual(JSON.parse(seen[0]!.body!), {
    name: "Clients/EPGS",
    labelListVisibility: "labelShow",
    messageListVisibility: "show",
    color: { backgroundColor: "#149e60", textColor: "#ffffff" },
  });
  assert.equal(created.labelListVisibility, "labelShow");
});

test("label names trim segments and reject empty or reserved names", () => {
  assert.equal(normalizeLabelName(" Clients / EPGS "), "Clients/EPGS");
  assert.throws(() => normalizeLabelName("Clients//EPGS"), /empty part/);
  assert.throws(() => normalizeLabelName("/Clients"), /empty part/);
  assert.throws(() => normalizeLabelName("Inbox"), /reserved by Gmail/);
  assert.throws(() => normalizeLabelName("[Gmail]/All Mail"), /reserved by Gmail/);
  assert.throws(() => normalizeLabelName("  "), /Enter a label name/);
});

test("labels.list carries visibility and rejects malformed catalogs", () => {
  const labels = parseGmailLabelsList({
    labels: [
      { id: "INBOX", name: "INBOX", type: "system" },
      {
        id: "Label_1",
        name: "Hidden",
        type: "user",
        labelListVisibility: "labelHide",
        messageListVisibility: "hide",
        color: { backgroundColor: "#fb4c2f", textColor: "#ffffff" },
      },
      { id: "Label_2", name: "Unread only", type: "user", labelListVisibility: "labelShowIfUnread" },
    ],
  });
  assert.equal(labels[0]!.labelListVisibility, "labelHide");
  assert.equal(labels[0]!.messageListVisibility, "hide");
  assert.equal(labels[1]!.labelListVisibility, "labelShowIfUnread");
  assert.throws(() => parseGmailLabelsList({}), /malformed/);
  assert.throws(() => parseGmailLabelsList({ labels: [] }), /malformed/);
  assert.throws(
    () => parseGmailLabelsList({ labels: [{ id: "Label_1", name: "Only user", type: "user" }] }),
    /no system labels/,
  );
});

test("setUserLabelColor patches the color and clears with color:null", async () => {
  const seen: { method: string; body?: string }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (_input, init) => {
      const body = typeof init?.body === "string" ? init.body : undefined;
      seen.push({ method: init?.method ?? "GET", body });
      const parsed = body ? (JSON.parse(body) as { color?: unknown }) : {};
      return new Response(
        JSON.stringify({
          id: "Label_22",
          name: "Notes",
          type: "user",
          ...(parsed.color ? { color: parsed.color } : {}),
        }),
        { status: 200 },
      );
    },
  });
  const colored = await client.setUserLabelColor("Label_22", {
    backgroundColor: "#149e5e",
    textColor: "#ffffff",
  });
  assert.equal(colored?.color?.backgroundColor, "#149e60");
  const cleared = await client.setUserLabelColor("Label_22", null);
  assert.equal(cleared?.color, undefined);
  assert.deepEqual(JSON.parse(seen[0]!.body!), { color: { backgroundColor: "#149e60", textColor: "#ffffff" } });
  assert.deepEqual(JSON.parse(seen[1]!.body!), { color: null });
  await assert.rejects(
    () => client.setUserLabelColor("Label_22", { backgroundColor: "#123456", textColor: "#ffffff" }),
    /isn't one Gmail allows/,
  );
});

test("clearing a color falls back to a full PUT when Gmail keeps it after color:null", async () => {
  const seen: { method: string; body?: string }[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (_input, init) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      seen.push({ method, body });
      if (method === "PATCH") {
        return new Response(
          JSON.stringify({
            id: "Label_22",
            name: "Notes",
            type: "user",
            labelListVisibility: "labelShowIfUnread",
            messageListVisibility: "hide",
            color: { backgroundColor: "#fb4c2f", textColor: "#ffffff" },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ id: "Label_22", name: "Notes", type: "user" }),
        { status: 200 },
      );
    },
  });
  const cleared = await client.setUserLabelColor("Label_22", null);
  assert.equal(cleared?.color, undefined);
  assert.equal(seen[1]!.method, "PUT");
  assert.deepEqual(JSON.parse(seen[1]!.body!), {
    id: "Label_22",
    name: "Notes",
    labelListVisibility: "labelShowIfUnread",
    messageListVisibility: "hide",
  });
});
