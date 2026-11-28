import assert from "node:assert/strict";
import test from "node:test";
import { LabelBatcher, labelKey, type BatchEntry, type BatchExecutor } from "./labelBatcher.js";
import { FakeClock } from "./testSupport.js";

type Call = { kind: "batch" | "thread"; ids: string[]; add: string[]; remove: string[]; at: number };

function harness(options: { failBatch?: (call: number) => string | null; failThread?: (id: string) => string | null; maxIds?: number } = {}) {
  const clock = new FakeClock();
  const calls: Call[] = [];
  const failed: { ids: string[]; message: string }[] = [];
  const writing: string[][] = [];
  let batchCalls = 0;
  const exec: BatchExecutor = {
    async batchModify(ids, add, remove) {
      calls.push({ kind: "batch", ids, add, remove, at: clock.now() });
      return options.failBatch?.(batchCalls++) ?? null;
    },
    async modifyThread(threadID, add, remove) {
      calls.push({ kind: "thread", ids: [threadID], add, remove, at: clock.now() });
      return options.failThread?.(threadID) ?? null;
    },
  };
  const batcher = new LabelBatcher<string>(exec, {
    clock,
    maxIds: options.maxIds,
    onWriting: (entries) => writing.push(entries.map((entry) => entry.threadID)),
    onFailed: (entries, message) => failed.push({ ids: entries.map((entry) => entry.meta), message }),
  });
  return { clock, calls, failed, writing, batcher };
}

function entry(n: number, extra: Partial<BatchEntry<string>> = {}): BatchEntry<string> {
  return {
    threadID: `t${n}`,
    add: [],
    remove: ["INBOX"],
    messageIDs: [`m${n}a`, `m${n}b`],
    meta: `c${n}`,
    ...extra,
  };
}

test("a burst of 500 archives becomes batchModify calls of at most 1,000 message ids", async () => {
  const h = harness();
  const work = Array.from({ length: 500 }, (_, i) => h.batcher.submit(entry(i)));
  await h.clock.settle(Promise.all(work));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]!.kind, "batch");
  assert.equal(h.calls[0]!.ids.length, 1000);
  assert.deepEqual(h.calls[0]!.remove, ["INBOX"]);
  assert.equal(h.failed.length, 0);
});

test("1,500 message ids split into chunks of whole threads, none over 1,000", async () => {
  const h = harness();
  const work = Array.from({ length: 500 }, (_, i) =>
    h.batcher.submit(entry(i, { messageIDs: [`m${i}a`, `m${i}b`, `m${i}c`] })),
  );
  await h.clock.settle(Promise.all(work));
  assert.deepEqual(h.calls.map((call) => call.ids.length), [999, 501]);
  const all = h.calls.flatMap((call) => call.ids);
  assert.equal(new Set(all).size, 1500);
  for (const call of h.calls) assert.ok(call.ids.length <= 1000);
});

test("different label changes go in separate calls, and the same thread keeps its order", async () => {
  const h = harness();
  const a = h.batcher.submit(entry(1));
  const b = h.batcher.submit(entry(2, { remove: ["UNREAD"], messageIDs: ["m2a"] }));
  const c = h.batcher.submit(entry(1, { add: ["INBOX"], remove: [], messageIDs: ["m1a", "m1b"] }));
  await h.clock.settle(Promise.all([a, b, c]));
  const keys = h.calls.map((call) => labelKey(call.add, call.remove));
  assert.equal(new Set(keys).size, 3);
  const archiveAt = keys.indexOf(labelKey([], ["INBOX"]));
  const unarchiveAt = keys.indexOf(labelKey(["INBOX"], []));
  assert.ok(archiveAt < unarchiveAt, "archive reached Gmail before the un-archive of the same thread");
});

test("a thread with unknown message ids falls back to threads.modify", async () => {
  const h = harness();
  const work = [
    h.batcher.submit(entry(1, { messageIDs: null })),
    h.batcher.submit(entry(2)),
    h.batcher.submit(entry(3, { messageIDs: [] })),
  ];
  await h.clock.settle(Promise.all(work));
  const kinds = h.calls.map((call) => `${call.kind}:${call.ids.join("+")}`).sort();
  assert.deepEqual(kinds, ["batch:m2a+m2b", "thread:t1", "thread:t3"]);
});

test("a thread with more ids than one call can carry falls back too", async () => {
  const h = harness({ maxIds: 3 });
  await h.clock.settle(h.batcher.submit(entry(1, { messageIDs: ["a", "b", "c", "d"] })));
  assert.deepEqual(h.calls.map((call) => call.kind), ["thread"]);
});

test("a failed batch call reports every thread in it once, and only those", async () => {
  const h = harness({ failBatch: (call) => (call === 0 ? "Gmail API error (500)" : null) });
  const work = Array.from({ length: 600 }, (_, i) => h.batcher.submit(entry(i, { messageIDs: [`m${i}`, `x${i}`] })));
  await h.clock.settle(Promise.all(work));
  assert.equal(h.calls.length, 2);
  assert.equal(h.failed.length, 1);
  assert.equal(h.failed[0]!.message, "Gmail API error (500)");
  assert.equal(h.failed[0]!.ids.length, 500);
  assert.deepEqual(h.failed[0]!.ids.slice(0, 2), ["c0", "c1"]);
});

test("a failed single thread reports just that thread", async () => {
  const h = harness({ failThread: (id) => (id === "t2" ? "boom" : null) });
  await h.clock.settle(Promise.all([1, 2, 3].map((n) => h.batcher.submit(entry(n, { messageIDs: null })))));
  assert.deepEqual(h.failed, [{ ids: ["c2"], message: "boom" }]);
});

test("writes that arrive far apart are not merged, and a steady trickle is cut off at the max wait", async () => {
  const h = harness();
  await h.clock.settle(h.batcher.submit(entry(1)));
  await h.clock.advance(1000);
  await h.clock.settle(h.batcher.submit(entry(2)));
  assert.equal(h.calls.length, 2);

  const trickle = harness();
  const work: Promise<void>[] = [];
  const started = trickle.clock.now();
  for (let i = 0; i < 30; i += 1) {
    work.push(trickle.batcher.submit(entry(i)));
    await trickle.clock.advance(20); // never quiet for the 40 ms window
  }
  await trickle.clock.settle(Promise.all(work));
  assert.ok(trickle.calls.length >= 2, "the max wait forced a flush before the trickle ended");
  assert.ok(trickle.calls[0]!.at - started <= 300);
});

test("onWriting sees every entry before the first call is sent", async () => {
  const h = harness();
  await h.clock.settle(Promise.all([h.batcher.submit(entry(1)), h.batcher.submit(entry(2))]));
  assert.deepEqual(h.writing, [["t1", "t2"]]);
});

test("drain sends what is queued and waits for it", async () => {
  const h = harness();
  const pending = h.batcher.submit(entry(1));
  await h.clock.settle(h.batcher.drain());
  assert.equal(h.calls.length, 1);
  await pending;
});

test("a duplicate archive of one thread sends its message ids once", async () => {
  const h = harness();
  await h.clock.settle(Promise.all([h.batcher.submit(entry(1)), h.batcher.submit(entry(1))]));
  assert.deepEqual(h.calls[0]!.ids, ["m1a", "m1b"]);
});
