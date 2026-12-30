import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { GmailAPIClient } from "./gmailApi.js";
import { listMailboxPage } from "./gmailSync.js";
import { LocalSearchPump, type PumpGmail, type PumpOut } from "./localSearchPump.js";
import { olderQuery, type OlderQuery } from "./olderMail.js";

/**
 * Regression guard for the messages.list migration: `threads.list` misses
 * mail the Gmail website shows, so no list path may call it again. The
 * client method is gone; this scan keeps a caller from quietly returning
 * under a new name in the list/sync/pump modules.
 */
test("no list path calls threads.list (threadPage) anymore", () => {
  const electronDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../electron");
  const listPaths = ["gmailApi.ts", "gmailSync.ts", "olderMail.ts", "localSearchPump.ts", "syncWorker.ts"];
  for (const file of listPaths) {
    const source = fs.readFileSync(path.join(electronDir, file), "utf8");
    assert.doesNotMatch(source, /(?<!message)threadPage/, `${file} must list through messageThreadPage`);
    assert.doesNotMatch(source, /"users\/me\/threads"/, `${file} must not list threads`);
    assert.doesNotMatch(source, /gmailUnits\("threads\.list"\)/, `${file} must not spend threads.list units`);
  }
});

test("every older-mail list goes through messageThreadPage with its label/query scope intact", async () => {
  const requests: unknown[] = [
    { kind: "z8l" },
    { kind: "unread" },
    { kind: "all" },
    { kind: "mailbox", mailbox: "inbox" },
    { kind: "mailbox", mailbox: "sent" },
    { kind: "mailbox", mailbox: "drafts" },
    { kind: "mailbox", mailbox: "trash" },
    { kind: "mailbox", mailbox: "spam" },
    { kind: "mailbox", mailbox: "archive" },
    { kind: "tab", tab: "primary" },
    { kind: "tab", tab: "social" },
    { kind: "label", id: "Label_42" },
  ];
  for (const request of requests) {
    const query = olderQuery(request);
    assert.ok(query, JSON.stringify(request));
    const calls: Record<string, unknown>[] = [];
    const client = {
      async messageThreadPage(args: Record<string, unknown>) {
        calls.push(args);
        return { ids: ["t1"], nextPageToken: "next" };
      },
    };
    const page = await listMailboxPage(client as unknown as GmailAPIClient, query, "tok");
    assert.deepEqual(page.ids, ["t1"]);
    assert.equal(calls.length, 1, query.key);
    assert.deepEqual(
      calls[0],
      {
        labelIds: query.labelIds,
        query: query.query,
        maxResults: query.pageSize,
        minThreads: query.pageSize,
        pageToken: "tok",
      },
      `${query.key} keeps its scope and asks for a full page of threads`,
    );
  }
});

test("trash/spam lists reach Gmail as messages.list with includeSpamTrash; all-mail does not", async () => {
  const seen: URL[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: async (input) => {
      seen.push(new URL(String(input)));
      return new Response(JSON.stringify({ messages: [{ id: "m1", threadId: "t1" }] }), { status: 200 });
    },
  });
  const list = (query: OlderQuery | null) => listMailboxPage(client, query!);
  await list(olderQuery({ kind: "mailbox", mailbox: "trash" }));
  await list(olderQuery({ kind: "mailbox", mailbox: "spam" }));
  await list(olderQuery({ kind: "all" }));
  await list(olderQuery({ kind: "tab", tab: "promotions" }));

  for (const url of seen) assert.ok(url.pathname.endsWith("/users/me/messages"), url.pathname);
  assert.deepEqual(seen[0]!.searchParams.getAll("labelIds"), ["TRASH"]);
  assert.equal(seen[0]!.searchParams.get("includeSpamTrash"), "true");
  assert.deepEqual(seen[1]!.searchParams.getAll("labelIds"), ["SPAM"]);
  assert.equal(seen[1]!.searchParams.get("includeSpamTrash"), "true");
  assert.equal(seen[2]!.searchParams.get("q"), "{in:inbox in:sent in:drafts} -in:spam -in:trash");
  assert.equal(seen[2]!.searchParams.get("includeSpamTrash"), null);
  assert.deepEqual(seen[3]!.searchParams.getAll("labelIds"), ["INBOX", "CATEGORY_PROMOTIONS"]);
  assert.equal(seen[3]!.searchParams.get("includeSpamTrash"), null);
});

test("search-pump reconcile lists messages and names a reappearing thread once", async () => {
  const pages: Record<string, { ids: string[]; next?: string }> = {
    "": { ids: ["a", "b"], next: "p2" },
    p2: { ids: ["a", "c"] },
  };
  const queries: (string | undefined)[] = [];
  const gmail: PumpGmail = {
    async messageThreadPage(args) {
      queries.push(args.query);
      const page = pages[args.pageToken ?? ""] ?? { ids: [] };
      return { ids: page.ids, nextPageToken: page.next };
    },
    async threadIfExists() {
      return null;
    },
    async history() {
      return { records: [], historyId: "200" };
    },
    async profile() {
      return { historyId: "100" };
    },
    async attachment() {
      return {};
    },
    async listUserLabels() {
      return [];
    },
  };
  const posted: PumpOut[] = [];
  const pump = new LocalSearchPump({
    gmail: async () => gmail,
    post: (msg) => posted.push(msg),
    now: () => 1_000_000,
    sleep: async () => {},
  });
  pump.start({ backfill_phase: "done", history_id: "50" });
  await pump.reconcile();
  pump.stop();
  assert.deepEqual(queries, ["in:anywhere", "in:anywhere"]);
  assert.deepEqual(posted.find((m) => m.type === "reconcile-ids"), {
    type: "reconcile-ids",
    liveThreadIds: ["a", "b", "c"],
    complete: true,
  });
  // getProfile (1) + two messages.list pages (5 each), not threads.list (10).
  assert.equal(pump.unitsSpent, 1 + 2 * 5);
});
