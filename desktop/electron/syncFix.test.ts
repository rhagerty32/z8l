import assert from "node:assert/strict";
import test from "node:test";
import { SyncFixQueue, mergeSyncFixRequest } from "./syncFixQueue.js";
import {
  SyncFixResyncGate,
  clearSyncFixPending,
  noteSyncFixMisses,
  noteSyncFixRemoval,
  parseSyncFixPending,
  pruneSyncFixPending,
  serializeSyncFixPending,
  unionSyncFixRequired,
} from "./syncFixGate.js";
import {
  SyncFixDeleteUnavailableError,
  deleteThreadForever,
  deltaCovers,
  hasNewInbound,
  mailboxBelongsToOtherAccount,
  mergeLabelDelta,
  preserveFreshMessages,
  rollbackLabelIDs,
  rollbackValue,
  trashGmailMessage,
} from "./syncFixWrites.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("sync queue coalesces waiting requests and upgrades merges", async () => {
  assert.deepEqual(mergeSyncFixRequest({ kind: "automatic", userVisible: false }, { kind: "full", userVisible: false }), {
    kind: "full",
    userVisible: true,
  });
  assert.deepEqual(
    mergeSyncFixRequest({ kind: "automatic", userVisible: true, part: "labels" }, { kind: "automatic", userVisible: true, part: "counts" }),
    { kind: "automatic", userVisible: true },
  );
  const runs: string[] = [];
  const queue = new SyncFixQueue(
    async (request) => {
      runs.push(`${request.kind}:${request.userVisible}`);
      await sleep(20);
      return true;
    },
    { watchdogMs: () => 1_000 },
  );
  const first = queue.enqueue({ kind: "automatic", userVisible: false });
  const second = queue.enqueue({ kind: "automatic", userVisible: false });
  const third = queue.enqueue({ kind: "full", userVisible: false });
  assert.equal(second, third);
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.deepEqual(runs, ["automatic:false", "full:true"]);
});

test("sync watchdog abandons a wedged run and starts the waiting sync", async () => {
  const watchdog: number[] = [];
  let calls = 0;
  const queue = new SyncFixQueue(
    async () => {
      calls += 1;
      if (calls === 1) await sleep(200);
      return true;
    },
    { watchdogMs: () => 30, onWatchdog: (_request, gen) => watchdog.push(gen) },
  );
  const wedged = queue.enqueue({ kind: "automatic", userVisible: false });
  const next = queue.enqueue({ kind: "automatic", userVisible: false });
  assert.equal(await wedged, false);
  assert.equal(await next, true);
  assert.equal(calls, 2);
  assert.equal(watchdog.length, 1);
  assert.equal(queue.isAbandoned(watchdog[0]!), true);
});

test("resync gate is consumed only by success and bounds recovery repeats", () => {
  const gate = new SyncFixResyncGate();
  const t0 = 1_000_000;
  assert.equal(gate.decide(t0, "h1", false), "full");
  gate.recordFullFailure(t0, "h1");
  // Failed full sync: no immediate retry, one recovery, then skip same cursor.
  assert.equal(gate.decide(t0 + 1_000, "h1", false), "skip");
  assert.equal(gate.decide(t0 + 61_000, "h1", false), "full");
  gate.recordFullSuccess(t0 + 61_000);
  // History expires again inside the success wait: recover once, then skip.
  assert.equal(gate.decide(t0 + 62_000, "h2", false), "recover");
  assert.equal(gate.decide(t0 + 92_000, "h2", false), "skip");
  assert.equal(gate.decide(t0 + 92_000, "h2", true), "recover");
  // After the wait, full is allowed again.
  assert.equal(gate.decide(t0 + 61_000 + 10 * 60_000 + 1, "h2", false), "full");
});

test("pending required unions, persists per account, and misses are time-spaced", () => {
  const state = parseSyncFixPending([], "a@example.com");
  unionSyncFixRequired(state, { t1: ["m1", "m2"] });
  unionSyncFixRequired(state, { t1: ["m2", "m3"], t2: ["m9"] });
  assert.deepEqual(state.rows.get("t1")?.required, ["m1", "m2", "m3"]);
  const restored = parseSyncFixPending(serializeSyncFixPending(state), "a@example.com");
  assert.deepEqual(restored.rows.get("t1")?.required, ["m1", "m2", "m3"]);
  const other = parseSyncFixPending(serializeSyncFixPending(state), "b@example.com");
  assert.equal(other.rows.size, 0);
  // Six drain batches in one poll count as one miss.
  for (let i = 0; i < 6; i += 1) noteSyncFixMisses(restored, ["t1"], 100_000 + i * 1_000);
  assert.equal(restored.rows.get("t1")?.misses, 1);
  let giveUp: string[] = [];
  for (let i = 1; i <= 5; i += 1) giveUp = noteSyncFixMisses(restored, ["t1"], 100_000 + i * 61_000).giveUp;
  assert.deepEqual(giveUp, ["t1"]);
  pruneSyncFixPending(restored, new Set(["t2"]));
  assert.equal(restored.rows.has("t1"), false);
  assert.equal(clearSyncFixPending(restored, "t2"), true);
});

test("404 removal parks first, accepts on a later recheck", () => {
  const state = parseSyncFixPending([], "a@example.com");
  assert.equal(noteSyncFixRemoval(state, "t1", 0), false);
  assert.equal(noteSyncFixRemoval(state, "t1", 5_000), false);
  assert.equal(noteSyncFixRemoval(state, "t1", 61_000), true);
  // Parked removal survives pruning while awaiting recheck.
  const parked = parseSyncFixPending([], "a@example.com");
  noteSyncFixRemoval(parked, "t9", 0);
  pruneSyncFixPending(parked, new Set());
  assert.equal(parked.rows.has("t9"), true);
});

test("label delta merge keeps earlier offline edits, latest direction wins", () => {
  assert.deepEqual(mergeLabelDelta({ add: ["A"], remove: [] }, { add: [], remove: ["B"] }), {
    add: ["A"],
    remove: ["B"],
  });
  assert.deepEqual(mergeLabelDelta({ add: ["A"], remove: [] }, { add: [], remove: ["A"] }), { add: [], remove: ["A"] });
  assert.deepEqual(mergeLabelDelta({ add: [], remove: ["A"] }, { add: ["A"], remove: [] }), { add: ["A"], remove: [] });
  assert.equal(deltaCovers({ add: [], remove: ["B"] }, { add: ["A"], remove: ["B"] }), false);
  assert.equal(deltaCovers({ add: ["A"], remove: ["B"] }, { add: ["A"], remove: ["B"] }), true);
});

test("new inbound detection releases read/spam intents", () => {
  const snapshot = { knownMessageIDs: ["m1"], knownInboundCount: 1 };
  assert.equal(hasNewInbound(snapshot, { latestInboundMessageID: "m1", inboundCount: 1 }, undefined), false);
  assert.equal(hasNewInbound(snapshot, { latestInboundMessageID: "m2", inboundCount: 2 }, undefined), true);
  assert.equal(
    hasNewInbound(snapshot, {}, [{ gmailMessageID: "m1" }, { gmailMessageID: "m2", fromSelf: true }]),
    false,
  );
  assert.equal(hasNewInbound(snapshot, {}, [{ gmailMessageID: "m2" }]), true);
});

test("rollback is value-matched and label rollback keeps newer edits", () => {
  assert.equal(rollbackValue("inbox", "archive", "archive"), "inbox");
  assert.equal(rollbackValue("primary", "social", "promotions"), "promotions");
  assert.deepEqual(rollbackValue(["A"], ["A", "B"], ["A", "B"]), ["A"]);
  assert.deepEqual(rollbackLabelIDs(["A", "C"], { add: ["B"], remove: ["A"] }, ["A"]), ["A", "C"]);
});

test("ingest freshness preserves a just-arrived reply, not an old deletion", () => {
  const existing = [
    { id: "c-m1", gmailMessageID: "m1", sentAt: "2026-12-25T10:00:00Z" },
    { id: "c-m2", gmailMessageID: "m2", sentAt: "2026-12-25T10:05:00Z" },
  ];
  const stale = [existing[0]!];
  const seen = new Map([["c\0m2", 1_000_000]]);
  assert.deepEqual(
    preserveFreshMessages(existing, stale, seen, "c", 1_060_000).map((m) => m.gmailMessageID),
    ["m1", "m2"],
  );
  // Same absence long after arrival is a genuine deletion and lands.
  assert.deepEqual(
    preserveFreshMessages(existing, stale, seen, "c", 1_000_000 + 10 * 60_000).map((m) => m.gmailMessageID),
    ["m1"],
  );
  // Local draft absent from Gmail snapshot stays.
  const withDraft = [...existing, { id: "draft", sentAt: "2026-12-25T10:06:00Z", isDraft: true }];
  assert.equal(preserveFreshMessages(withDraft, stale, seen, "c", 9_999_999).length, 2);
});

test("delete dispatch uses a real delete when present, else says so", async () => {
  const calls: string[] = [];
  const client = {
    batchModifyMessages: async (ids: string[], add: string[], remove: string[]) => {
      calls.push(`batch:${ids.join(",")}:${add.join(",")}:${remove.join(",")}`);
    },
  };
  await assert.rejects(deleteThreadForever(client, "t1", ["m1"]), SyncFixDeleteUnavailableError);
  await trashGmailMessage(client, "m1");
  assert.deepEqual(calls, ["batch:m1:TRASH:INBOX"]);
  await deleteThreadForever({ ...client, deleteThread: async (id: string) => void calls.push(`del:${id}`) }, "t2", []);
  assert.deepEqual(calls.at(-1), "del:t2");
});

test("account switch detection", () => {
  assert.equal(mailboxBelongsToOtherAccount("a@example.com", [], "b@example.com"), true);
  assert.equal(mailboxBelongsToOtherAccount("a@example.com", ["a@example.com"], "a@example.com"), false);
  assert.equal(mailboxBelongsToOtherAccount(null, ["a@example.com"], "b@example.com"), true);
  assert.equal(mailboxBelongsToOtherAccount(null, [], "b@example.com"), false);
});
