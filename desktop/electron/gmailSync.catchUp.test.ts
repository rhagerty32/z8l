import assert from "node:assert/strict";
import test from "node:test";
import { catchUpRefreshIDs, gapReconcileCandidates, GmailSync, isStaleInboxThread, mergeListPrefixes } from "./gmailSync.js";
import { jsonResponse } from "./testSupport.js";

function mockThread(id: string, labels: string[] = ["INBOX"]) {
  return {
    id,
    messages: [
      {
        id: `m-${id}`,
        threadId: id,
        labelIds: labels,
        snippet: `snippet ${id}`,
        internalDate: "1700000000000",
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Sender <sender@example.com>" },
            { name: "To", value: "me@example.com" },
            { name: "Subject", value: `Thread ${id}` },
          ],
        },
      },
    ],
  };
}

test("staleInboxThreadIDs include trash and archive, but not inbox or spam", () => {
  assert.equal(isStaleInboxThread({ gmailThreadID: "t-arch", mailbox: "archive" }), true);
  assert.equal(isStaleInboxThread({ gmailThreadID: "t-trash", mailbox: "trash" }), true);
  assert.equal(isStaleInboxThread({ gmailThreadID: "t-sent", mailbox: "sent" }), true);
  assert.equal(isStaleInboxThread({ gmailThreadID: "t-inbox", mailbox: "inbox" }), false);
  assert.equal(isStaleInboxThread({ gmailThreadID: "t-spam", mailbox: "spam" }), false);
  assert.equal(isStaleInboxThread({ mailbox: "trash" }), false);
});

test("catch-up refresh includes a known archived thread Gmail listed in Inbox", () => {
  const known = new Set(["t-inbox", "t-archived", "t-sent"]);
  const stale = new Set(["t-archived", "t-sent"]);
  const seen = new Set<string>();
  assert.deepEqual(
    catchUpRefreshIDs(["t-inbox", "t-archived", "t-new"], known, seen, "inbox", stale),
    ["t-archived", "t-new"],
  );
  assert.deepEqual(
    catchUpRefreshIDs(["t-sent", "t-new-sent"], known, seen, "sent", stale),
    ["t-new-sent"],
    "Sent catch-up still only fetches unknown threads",
  );
});

test("catchUpNew re-fetches a known archived thread that Gmail's Inbox list returns", async () => {
  const original = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "threads") {
      const label = url.searchParams.get("labelIds") ?? "INBOX";
      if (label === "INBOX") {
        return jsonResponse({ threads: [{ id: "t-known" }, { id: "t-archived" }] });
      }
      return jsonResponse({ threads: [] });
    }
    if (path === "messages") return jsonResponse({ messages: [] });
    if (path.startsWith("threads/")) {
      const id = path.slice("threads/".length);
      fetched.push(id);
      return jsonResponse(mockThread(id, id === "t-archived" ? ["INBOX", "UNREAD"] : ["INBOX"]));
    }
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const known = new Set(["t-known", "t-archived"]);
    const stale = new Set(["t-archived"]);
    const result = await GmailSync.catchUpNew("me@example.com", "token", known, undefined, true, known, stale);
    assert.deepEqual(fetched, ["t-archived"]);
    assert.equal(result.mail.conversations.length, 1);
    assert.equal(result.mail.conversations[0]!.gmailThreadID, "t-archived");
    assert.equal(result.mail.conversations[0]!.mailbox, "inbox");
  } finally {
    globalThis.fetch = original;
  }
});

test("catchUpNew does not re-fetch a known Inbox thread, even when it sits next to a stale one", async () => {
  const original = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "threads") {
      return jsonResponse({ threads: [{ id: "t-known" }, { id: "t-archived" }] });
    }
    if (path === "messages") return jsonResponse({ messages: [] });
    if (path.startsWith("threads/")) {
      const id = path.slice("threads/".length);
      fetched.push(id);
      return jsonResponse(mockThread(id));
    }
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const known = new Set(["t-known", "t-archived"]);
    await GmailSync.catchUpNew("me@example.com", "token", known, undefined, true, known, new Set(["t-archived"]));
    assert.deepEqual(fetched, ["t-archived"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("catchUpNew re-fetches a known trashed thread Gmail listed in Inbox as mixed labels", async () => {
  const original = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "threads") {
      const label = url.searchParams.get("labelIds") ?? "INBOX";
      if (label === "INBOX") return jsonResponse({ threads: [{ id: "t-trashed" }] });
      return jsonResponse({ threads: [] });
    }
    if (path === "messages") return jsonResponse({ messages: [] });
    if (path.startsWith("threads/")) {
      fetched.push(path.slice("threads/".length));
      return jsonResponse({
        id: "t-trashed",
        messages: [
          {
            id: "m-old",
            threadId: "t-trashed",
            labelIds: ["TRASH"],
            snippet: "old",
            internalDate: "1700000000000",
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "Sender <sender@example.com>" },
                { name: "To", value: "me@example.com" },
                { name: "Subject", value: "Thread t-trashed" },
              ],
            },
          },
          {
            id: "m-new",
            threadId: "t-trashed",
            labelIds: ["INBOX", "UNREAD"],
            snippet: "reply",
            internalDate: "1700000001000",
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "Sender <sender@example.com>" },
                { name: "To", value: "me@example.com" },
                { name: "Subject", value: "Re: Thread t-trashed" },
              ],
            },
          },
        ],
      });
    }
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const known = new Set(["t-trashed"]);
    const stale = new Set(["t-trashed"]);
    const result = await GmailSync.catchUpNew("me@example.com", "token", known, undefined, true, known, stale);
    assert.deepEqual(fetched, ["t-trashed"]);
    assert.equal(result.mail.conversations[0]!.mailbox, "inbox");
    assert.equal(result.mail.conversations[0]!.unread, true);
  } finally {
    globalThis.fetch = original;
  }
});

test("peekNewThreads re-fetches a known archived thread listed in Inbox", async () => {
  const original = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "threads") {
      const label = url.searchParams.get("labelIds") ?? "";
      if (label === "INBOX") return jsonResponse({ threads: [{ id: "t-archived" }, { id: "t-known" }] });
      if (label === "DRAFT") return jsonResponse({ threads: [] });
      return jsonResponse({ threads: [] });
    }
    if (path === "messages") return jsonResponse({ messages: [] });
    if (path.startsWith("threads/")) {
      const id = path.slice("threads/".length);
      fetched.push(id);
      return jsonResponse(mockThread(id, ["INBOX"]));
    }
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const known = new Set(["t-archived", "t-known"]);
    const mail = await GmailSync.peekNewThreads("me@example.com", "token", known, new Set(["t-archived"]));
    assert.deepEqual(fetched, ["t-archived"]);
    assert.equal(mail.conversations[0]!.mailbox, "inbox");
  } finally {
    globalThis.fetch = original;
  }
});

test("catchUpNew continues past a page whose only refreshes are stale-inbox threads", async () => {
  const original = globalThis.fetch;
  const fetched: string[] = [];
  const listed: (string | null)[] = [];
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "threads") {
      const pageToken = url.searchParams.get("pageToken");
      listed.push(pageToken);
      if (!pageToken) {
        // Page 1: all known, one stale (archived locally, back in Inbox).
        return jsonResponse({ threads: [{ id: "t-known" }, { id: "t-stale-1" }], nextPageToken: "p2" });
      }
      // Page 2: another stale thread deeper in the gap, then overlap.
      return jsonResponse({ threads: [{ id: "t-stale-2" }, { id: "t-known-2" }] });
    }
    if (path === "messages") return jsonResponse({ messages: [] });
    if (path.startsWith("threads/")) {
      const id = path.slice("threads/".length);
      fetched.push(id);
      return jsonResponse(mockThread(id));
    }
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const known = new Set(["t-known", "t-known-2", "t-stale-1", "t-stale-2"]);
    const stale = new Set(["t-stale-1", "t-stale-2"]);
    const result = await GmailSync.catchUpNew("me@example.com", "token", known, undefined, true, known, stale);
    assert.deepEqual([...fetched].sort(), ["t-stale-1", "t-stale-2"]);
    assert.equal(result.mail.conversations.length, 2);
    assert.ok(listed.includes("p2"), "walked to page 2 instead of stopping at page 1");
  } finally {
    globalThis.fetch = original;
  }
});

test("mergeListPrefixes keeps tab/label prefixes and tails behind the fresh head", () => {
  const merged = mergeListPrefixes(
    { "box:inbox": ["a", "b", "c"], "box:tab:promotions": ["p1"], "label:Label_1": ["l1"] },
    { "box:inbox": ["d", "a"] },
  );
  assert.deepEqual(merged["box:inbox"], ["d", "a", "b", "c"]);
  assert.deepEqual(merged["box:tab:promotions"], ["p1"]);
  assert.deepEqual(merged["label:Label_1"], ["l1"]);
});

test("gapReconcileCandidates flags newer-than-page local threads, not older ones", () => {
  const result = gapReconcileCandidates({
    local: [
      { gmailThreadID: "moved", mailbox: "inbox", lastMessageAt: "2026-12-24T00:00:00.000Z" },
      { gmailThreadID: "older", mailbox: "inbox", lastMessageAt: "2026-12-01T00:00:00.000Z" },
      { gmailThreadID: "present", mailbox: "inbox", lastMessageAt: "2026-12-24T00:00:00.000Z" },
      { gmailThreadID: "fetched", mailbox: "inbox", lastMessageAt: "2026-12-24T00:00:00.000Z" },
      { gmailThreadID: "spam-gone", mailbox: "spam", lastMessageAt: "2026-12-01T00:00:00.000Z" },
    ],
    fresh: { "box:inbox": ["present", "x"], "box:spam": [] },
    exhausted: { "box:spam": true },
    freshOldestAt: { "box:inbox": "2026-12-20T00:00:00.000Z" },
    alreadyFetched: new Set(["fetched"]),
  });
  assert.deepEqual(result.gmailThreadIDs.sort(), ["moved", "spam-gone"]);
  assert.deepEqual(result.byMailbox.inbox, ["moved"]);
});

test("pullChanges unions parked and new required messages instead of overwriting", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (path === "history") {
      return jsonResponse({
        historyId: "200",
        history: [
          { id: "150", messagesAdded: [{ message: { id: "m-new", threadId: "t1" } }] },
          { id: "160", labelsAdded: [{ message: { id: "m2", threadId: "t-empty" }, labelIds: ["INBOX"] }] },
        ],
      });
    }
    if (path === "threads/t1") {
      // Short read: contains neither the parked requirement nor the new one.
      return jsonResponse(mockThread("t1"));
    }
    if (path === "threads/t-empty") return jsonResponse({ id: "t-empty", messages: [{ id: "m2", threadId: "t-empty", labelIds: ["INBOX"], internalDate: "1700000000000", payload: { headers: [] } }] });
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const delta = await GmailSync.pullChanges("me@example.com", "token", "100", {
      knownThreadIDs: new Set(["t1", "t-empty"]),
      requiredByThread: new Map([["t1", ["m-parked"]]]),
    });
    // t1 stays parked with both requirements unioned.
    assert.ok(delta.pendingThreadIDs.includes("t1"));
    assert.deepEqual([...(delta.pendingRequired?.t1 ?? [])].sort(), ["m-new", "m-parked"]);
    assert.equal(delta.historyID, "200");
  } finally {
    globalThis.fetch = original;
  }
});
