import assert from "node:assert/strict";
import test from "node:test";
import { makeIndex } from "../test/harness.ts";
import { thread, ACCOUNT, type MessageSpec } from "../test/fixtures.ts";
import { applyHistory } from "./history.ts";
import { reconcileThreads } from "./reconcile.ts";
import { LABELS } from "../test/harness.ts";
import { indexFileName } from "../db/open.ts";

const carly = "Carly Moss <carly@epgs.com>";

function corpus() {
  return [
    thread("t-rev", [{ id: "m-rev", from: carly, subject: "EPGS fees", body: "We want to revisit the revenue share before we sign. 70/30 feels high.", labels: ["INBOX", "UNREAD", "Label_1"] }]),
    thread("t-spot", [{ id: "m-spot", from: "Linear <notifications@linear.app>", subject: "SPOT-2592 citation bug", body: "SPOT-2592: citations writtenBy shows the wrong email. Also see SPOT-2593.", labels: ["INBOX", "CATEGORY_UPDATES"] }]),
    thread("t-spot-near", [{ id: "m-spot-near", from: "Linear <notifications@linear.app>", subject: "SPOT-2593 follow up", body: "SPOT 2592 mentioned loosely: spot and 2592 separately.", labels: ["INBOX"] }]),
    thread("t-inv", [{ id: "m-inv", from: "Billing <billing@vendor.com>", subject: "Invoice INV-10442", body: "Your invoice INV-10442 for November is attached.", labels: ["INBOX"],
      attachments: [{ filename: "INV-10442.pdf", mimeType: "application/pdf", attachmentId: "att-inv" }] }]),
    thread("t-plate", [{ id: "m-plate", from: "Enforcement <lpr@spotparking.com>", subject: "Plate read", body: "Plate 7ABC123 parked without a session at Tradewinds.", labels: ["INBOX"] }]),
    thread("t-sent", [{ id: "m-sent", from: `Ryan <${ACCOUNT}>`, to: carly, subject: "Re: hardware quote", body: "Sending the Tradewinds hardware quote now.", labels: ["SENT"] }]),
    thread("t-trash", [{ id: "m-trash", from: "Old <old@x.com>", subject: "Trashed revenue note", body: "revenue share draft we threw away", labels: ["TRASH"] }]),
    thread("t-spam", [{ id: "m-spam", from: "Spam <spam@x.com>", subject: "Win revenue share now", body: "revenue share scam", labels: ["SPAM"] }]),
    thread("t-phrase", [{ id: "m-phrase", from: "Dean <dean@x.com>", subject: "Order of words", body: "share revenue is not the same order as the phrase", labels: ["INBOX"] }]),
    thread("t-lunch", [{ id: "m-lunch", from: "Sam <sam@x.com>", subject: "Lunch Friday", body: "Want to grab lunch Friday at noon?", labels: ["INBOX", "Label_2"] }]),
  ];
}

test("index file names are per account and never contain the address", () => {
  const name = indexFileName("Ryan@Example.com ");
  assert.equal(name, indexFileName("ryan@example.com"));
  assert.match(name, /^index-[0-9a-f]{16}\.sqlite$/);
});

test('"exact phrase" returns only threads with the words in order', async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const ids = await ix.threadIds('"revenue share" ');
  assert.deepEqual(new Set(ids), new Set(["t-rev", "t-trash"]));
  assert.ok(!ids.includes("t-phrase"));
});

test("identifiers return exact hits only, right thread first", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  assert.deepEqual(await ix.threadIds("SPOT-2592 "), ["t-spot"]);
  assert.deepEqual(await ix.threadIds("INV-10442 "), ["t-inv"]);
  assert.deepEqual(await ix.threadIds("7ABC123 "), ["t-plate"]);
  assert.deepEqual(new Set(await ix.threadIds("carly@epgs.com ")), new Set(["t-rev", "t-sent"]));
  const hits = (await ix.search("SPOT-2592 ")).final!;
  assert.equal(hits.every((hit) => hit.matchedBy === "exact"), true);
});

test("operators filter: from, to, subject, label, has, type, filename, in, is, -word", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  assert.deepEqual(await ix.threadIds("from:carly"), ["t-rev"]);
  assert.deepEqual(await ix.threadIds("to:carly"), ["t-sent"]);
  assert.deepEqual(await ix.threadIds("from:me"), ["t-sent"]);
  assert.deepEqual(await ix.threadIds("subject:lunch "), ["t-lunch"]);
  assert.deepEqual(await ix.threadIds("label:clients"), ["t-rev"]);
  assert.deepEqual(await ix.threadIds("label:hardware"), ["t-lunch"]);
  assert.deepEqual(await ix.threadIds("has:attachment"), ["t-inv"]);
  assert.deepEqual(await ix.threadIds("type:pdf"), ["t-inv"]);
  assert.deepEqual(await ix.threadIds("has:pdf"), ["t-inv"]);
  assert.deepEqual(await ix.threadIds("filename:INV "), ["t-inv"]);
  assert.deepEqual(await ix.threadIds("in:sent"), ["t-sent"]);
  assert.deepEqual(await ix.threadIds("is:unread"), ["t-rev"]);
  const tradewinds = await ix.threadIds("tradewinds ");
  assert.deepEqual(new Set(tradewinds), new Set(["t-plate", "t-sent"]));
  assert.deepEqual(await ix.threadIds("tradewinds -plate "), ["t-sent"]);
  assert.deepEqual(await ix.threadIds("is:banana"), []);
});

test("plain search includes trash but not spam; in:anywhere includes both", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const normal = await ix.threadIds("revenue ");
  assert.ok(normal.includes("t-trash"), "trashed mail is searchable without in:trash");
  assert.ok(!normal.includes("t-spam"), "spam stays out of plain search");
  assert.ok(normal.includes("t-rev"));
  assert.deepEqual(await ix.threadIds("in:trash revenue "), ["t-trash"]);
  assert.deepEqual(await ix.threadIds("in:spam revenue "), ["t-spam"]);
  const anywhere = await ix.threadIds("in:anywhere revenue ");
  assert.ok(anywhere.includes("t-trash") && anywhere.includes("t-spam") && anywhere.includes("t-rev"));
});

test("prefix while typing: revenu already finds revenue", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  assert.ok((await ix.threadIds("revenu")).includes("t-rev"));
  assert.ok((await ix.threadIds("tradew")).includes("t-plate"));
});

test("is:pinned / in:snoozed come back as renderer post-filters", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const out = await ix.search("is:pinned lunch ");
  assert.deepEqual(out.post, { pinned: true });
  assert.deepEqual(out.final!.map((h) => h.gmailThreadId), ["t-lunch"]);
});

test("a quoted reply chain indexes each reply once (short chunks, not growing ones)", async () => {
  const ix = makeIndex();
  const messages: MessageSpec[] = [];
  let history = "";
  for (let i = 0; i < 10; i++) {
    const own = `Reply number ${i} about the Naples garage gate schedule item ${i}.`;
    const body = history ? `${own}\n\nOn Mon, Nov 30, 2026 at 9:00 AM Carly Moss <carly@epgs.com> wrote:\n${history.split("\n").map((l) => `> ${l}`).join("\n")}` : own;
    messages.push({ id: `m-q${i}`, from: i % 2 ? carly : `Ryan <${ACCOUNT}>`, subject: "Naples gate", body, date: `Tue, ${i + 1} Dec 2026 10:00:00 -0700`, labels: ["INBOX"] });
    history = body;
  }
  ix.add(thread("t-chain", messages));
  const rows = ix.db.prepare("SELECT clean_text FROM chunks WHERE thread_id = 't-chain' ORDER BY id").all() as { clean_text: string }[];
  assert.equal(rows.length, 10);
  for (const row of rows) assert.ok(row.clean_text.length < 120, row.clean_text);
  const repeated = ix.db.prepare("SELECT COUNT(*) AS n FROM chunks WHERE clean_text LIKE '%Reply number 0 %'").get() as { n: number };
  assert.equal(Number(repeated.n), 1);
});

test("re-indexing the same thread (resume after a crash) never duplicates rows", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const before = ix.store.counts();
  ix.add(...corpus());
  ix.add(...corpus());
  assert.deepEqual(ix.store.counts(), before);
  const docs = ix.db.prepare("SELECT COUNT(*) AS n FROM docs").get() as { n: number };
  assert.equal(Number(docs.n), corpus().length);
});

test("history: delete forever removes hits; trash stays searchable; spam hides; untrash and unknown refetch", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  let outcome = applyHistory(ix.store, [{ messagesDeleted: [{ message: { id: "m-lunch", threadId: "t-lunch" } }] }], LABELS);
  ix.engine.removeVectors(outcome.result.removedChunkIds);
  assert.deepEqual(await ix.threadIds("lunch "), []);
  assert.ok(outcome.result.removedChunkIds.length > 0);

  applyHistory(ix.store, [{ labelsAdded: [{ message: { id: "m-plate", threadId: "t-plate" }, labelIds: ["TRASH"] }], labelsRemoved: [{ message: { id: "m-plate", threadId: "t-plate" }, labelIds: ["INBOX"] }] }], LABELS);
  ix.engine.touch();
  assert.deepEqual(await ix.threadIds("plate "), ["t-plate"]);
  assert.deepEqual(await ix.threadIds("in:trash plate "), ["t-plate"]);
  applyHistory(ix.store, [{ labelsRemoved: [{ message: { id: "m-plate", threadId: "t-plate" }, labelIds: ["TRASH"] }], labelsAdded: [{ message: { id: "m-plate", threadId: "t-plate" }, labelIds: ["INBOX"] }] }], LABELS);
  ix.engine.touch();
  assert.deepEqual(await ix.threadIds("plate "), ["t-plate"]);

  applyHistory(ix.store, [{ labelsAdded: [{ message: { id: "m-plate", threadId: "t-plate" }, labelIds: ["SPAM"] }], labelsRemoved: [{ message: { id: "m-plate", threadId: "t-plate" }, labelIds: ["INBOX"] }] }], LABELS);
  assert.deepEqual(await ix.threadIds("plate "), []);
  assert.deepEqual(await ix.threadIds("in:spam plate "), ["t-plate"]);

  outcome = applyHistory(ix.store, [{ messagesAdded: [{ message: { id: "m-new", threadId: "t-new" } }] }, { labelsAdded: [{ message: { id: "m-unknown", threadId: "t-unknown" }, labelIds: ["STARRED"] }] }], LABELS);
  assert.deepEqual(outcome.needThreads.sort(), ["t-new", "t-unknown"]);
});

test("new mail is searchable as soon as its thread is indexed", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  assert.deepEqual(await ix.threadIds("geofence "), []);
  ix.add(thread("t-fresh", [{ id: "m-fresh", from: carly, subject: "Geofence", body: "New geofence rules for Naples.", labels: ["INBOX", "UNREAD"] }]));
  assert.deepEqual(await ix.threadIds("geofence "), ["t-fresh"]);
});

test("reconcile drops threads Gmail no longer has and lists the missing ones", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const live = corpus().map((t) => t.id).filter((id) => id !== "t-lunch").concat(["t-missing"]);
  const partial = reconcileThreads(ix.store, live, false);
  assert.equal(partial.result, null);
  const outcome = reconcileThreads(ix.store, live, true);
  assert.deepEqual(outcome.missing, ["t-missing"]);
  assert.deepEqual(await ix.threadIds("lunch "), []);
  assert.equal(new Set(ix.store.allThreadIds()).has("t-lunch"), false);
});

test("a thread that loses a message (deleted forever) drops it on refetch", async () => {
  const ix = makeIndex();
  ix.add(thread("t-two", [
    { id: "m-a", from: carly, subject: "Two", body: "alpha message text", labels: ["INBOX"] },
    { id: "m-b", from: carly, subject: "Two", body: "bravo message text", labels: ["INBOX"], date: "Wed, 2 Dec 2026 10:00:00 -0700" },
  ]));
  assert.deepEqual(await ix.threadIds("bravo "), ["t-two"]);
  ix.add(thread("t-two", [{ id: "m-a", from: carly, subject: "Two", body: "alpha message text", labels: ["INBOX"] }]));
  assert.deepEqual(await ix.threadIds("bravo "), []);
  assert.deepEqual(await ix.threadIds("alpha "), ["t-two"]);
});

test("without a model, the final stage is the exact hits (graceful degradation)", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const out = await ix.search("revenue share");
  assert.equal(ix.engine.semanticReady, false);
  assert.deepEqual(out.final!.map((h) => h.gmailThreadId), out.exact!.map((h) => h.gmailThreadId));
  assert.ok(out.final!.every((h) => h.matchedBy === "exact"));
});

test("a superseded request stops between stages and emits nothing more", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const stages: string[] = [];
  let stale = false;
  await ix.engine.run("revenue share", {
    isStale: () => stale,
    yieldToLoop: async () => {
      stale = true;
    },
    emit: (stage) => stages.push(stage),
  });
  assert.deepEqual(stages, ["exact"]);
});

test("chunk ids sort by send time (newest-first FTS walk), whatever order backfill inserts them", async () => {
  const ix = makeIndex();
  ix.add(
    thread("t-new", [{ id: "m-new", from: carly, subject: "fees new", body: "revenue share new", date: "Tue, 1 Dec 2026 10:00:00 -0700" }]),
    thread("t-old", [{ id: "m-old", from: carly, subject: "fees old", body: "revenue share old", date: "Tue, 1 Dec 2020 10:00:00 -0700" }]),
    thread("t-same", [{ id: "m-same", from: carly, subject: "fees same second", body: "revenue share same", date: "Tue, 1 Dec 2026 10:00:00 -0700" }]),
  );
  const ids = ix.db.prepare("SELECT c.id, c.thread_id FROM chunks c ORDER BY c.id DESC").all() as { id: number; thread_id: string }[];
  assert.deepEqual(ids.map((row) => row.thread_id), ["t-same", "t-new", "t-old"]);
  assert.ok(ids.every((row) => Number.isSafeInteger(Number(row.id))));
  assert.deepEqual((await ix.threadIds("revenue share")).sort(), ["t-new", "t-old", "t-same"]);
});

test("filtered exact search walks past the newest page to find older matches; -word is doc-level", async () => {
  const ix = makeIndex();
  const many = Array.from({ length: 1100 }, (_, i) =>
    thread(`t-n${i}`, [{ id: `m-n${i}`, from: "Sam <sam@x.com>", subject: `update ${i}`, body: "revenue numbers for the week", date: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toUTCString() }]),
  );
  ix.add(
    thread("t-dean-old", [{ id: "m-dean-old", from: "Dean <dean@ops.com>", subject: "old note", body: "revenue numbers from last year", date: "Tue, 1 Dec 2020 10:00:00 -0700" }]),
    ...many,
  );
  assert.deepEqual(await ix.threadIds("from:dean revenue"), ["t-dean-old"]);
  assert.ok((await ix.threadIds("revenue -sam")).includes("t-dean-old"));
  assert.ok(!(await ix.threadIds("revenue -dean")).includes("t-dean-old"));
});

test("pruneThreads drops docs but keeps the indexed_messages tombstone (issue #138)", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  assert.ok((await ix.threadIds("tradewinds ")).includes("t-plate"));
  ix.store.pruneThreads(["t-plate"]);
  ix.engine.touch();
  assert.ok(!(await ix.threadIds("tradewinds ")).includes("t-plate"), "pruned body text no longer matches");
  // The tombstone stops backfill from re-adding the pruned thread.
  assert.deepEqual(ix.store.missingThreads(["t-plate"]), []);
  assert.equal(ix.store.isMessageIndexed("m-plate"), true);
  // Other threads are untouched.
  assert.ok((await ix.threadIds("tradewinds ")).includes("t-sent"));
});
