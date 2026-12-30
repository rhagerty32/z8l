import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  SendOutbox,
  fileSendOutboxStorage,
  offlineRetryDelayMs,
  type SendOutboxStorage,
} from "./sendOutbox.js";
import type { QueuedSendRecord, SendMailPayload, SendResultEvent } from "./types.js";

/**
 * Fault injection for the send pipeline: every kill point, storage failure
 * at every persist, transport failure class, and race the undo window
 * allows. A "crash" is a fresh SendOutbox over the same persisted snapshot
 * (the old instance and its timers are abandoned, as a dead process's
 * would be). Invariants throughout: zero lost (queued mail eventually sends
 * or surfaces as a failed record for draft restore) and zero duplicates
 * (the fake transport never accepts the same id twice).
 */

function payload(id = "m1", conversationID = "t1"): SendMailPayload {
  return {
    kind: "reply",
    optimisticConversationID: conversationID,
    optimisticMessage: {
      id,
      conversationID,
      from: "me@x.com",
      sentAt: "2026-12-20T12:00:00.000Z",
      body: "hello",
      recipientEmails: ["a@x.com"],
      attachments: [],
    },
    to: ["a@x.com"],
    cc: [],
    bcc: [],
    subject: "Hi",
    text: "hello",
    attachments: [],
  };
}

type Transport = (payload: SendMailPayload) => Promise<{ conversationID: string }>;

function harness(options: {
  transport?: Transport;
  /** Return true to make this save throw. Receives the 1-based save count and records. */
  failSave?: (saveCount: number, records: QueuedSendRecord[]) => boolean;
  failLoadTimes?: number;
  onResult?: (event: SendResultEvent) => void;
  log?: (line: string) => void;
} = {}) {
  let stored: QueuedSendRecord[] = [];
  let saves = 0;
  let loadsToFail = options.failLoadTimes ?? 0;
  const storage: SendOutboxStorage = {
    load: () => {
      if (loadsToFail > 0) {
        loadsToFail -= 1;
        throw new Error("database is locked");
      }
      return structuredClone(stored);
    },
    save: (records) => {
      saves += 1;
      if (options.failSave?.(saves, records)) throw new Error("disk full");
      stored = structuredClone(records);
    },
  };
  const accepted: string[] = [];
  const attempts: string[] = [];
  const results: SendResultEvent[] = [];
  let clock = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const transport: Transport =
    options.transport ??
    (async (item) => {
      accepted.push(item.optimisticMessage.id);
      return { conversationID: item.optimisticConversationID };
    });
  const makeOutbox = () =>
    new SendOutbox(storage, {
      send: async (item) => {
        attempts.push(item.optimisticMessage.id);
        return transport(item);
      },
      onResult: (event) => {
        results.push(event);
        options.onResult?.(event);
      },
      now: () => clock,
      setTimer: (fn, ms) => {
        const handle = ++seq;
        timers.set(handle, { at: clock + ms, fn });
        return handle;
      },
      clearTimer: (handle) => {
        timers.delete(handle as number);
      },
      random: () => 1, // no jitter: nominal backoff delays
      log: options.log,
    });
  let outbox = makeOutbox();
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const tick = async (ms: number) => {
    clock += ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= clock).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      due[1].fn();
      await settle();
    }
    await settle();
  };
  /** Process death + relaunch over the same disk. Old timers die with it. */
  const crash = () => {
    timers.clear();
    outbox = makeOutbox();
    return outbox;
  };
  return {
    get outbox() {
      return outbox;
    },
    accepted,
    attempts,
    results,
    tick,
    settle,
    crash,
    stored: () => structuredClone(stored),
    seed: (records: QueuedSendRecord[]) => {
      stored = structuredClone(records);
    },
    now: () => clock,
    saveCount: () => saves,
  };
}

const record = (id: string, state: QueuedSendRecord["state"], extra: Partial<QueuedSendRecord> = {}): QueuedSendRecord => ({
  id,
  payload: payload(id),
  deadline: 0,
  createdAt: 0,
  state,
  attempts: state === "queued" ? 0 : 1,
  ...extra,
});

// ---------- Kill points ----------

test("kill before queue write: enqueue throws, nothing stored, draft stays with the caller", async () => {
  for (let i = 0; i < 100; i += 1) {
    const h = harness({ failSave: () => true });
    assert.throws(() => h.outbox.enqueue(payload(), 5000), /disk full/);
    assert.deepEqual(h.stored(), []);
    assert.deepEqual(h.attempts, []);
    h.crash().recover();
    await h.settle();
    assert.deepEqual(h.accepted, [], "a send that was never confirmed durable must not appear later");
  }
});

test("kill during the undo buffer: relaunch sends exactly once, however often it recovers", async () => {
  for (let i = 0; i < 100; i += 1) {
    const h = harness();
    h.outbox.enqueue(payload(), 5000);
    await h.tick(i * 37 % 5000); // die somewhere inside the window
    const relaunched = h.crash();
    relaunched.recover();
    await h.settle();
    relaunched.recover();
    await h.settle();
    assert.deepEqual(h.accepted, ["m1"]);
    assert.deepEqual(h.stored(), []);
  }
});

test("kill mid-transport: the sending record becomes ambiguous and is never resent", async () => {
  let release: (() => void) | undefined;
  const h = harness({
    transport: async (item) => {
      h.accepted.push(item.optimisticMessage.id); // Gmail may have committed
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { conversationID: "t1" };
    },
  });
  h.outbox.enqueue(payload(), 5000);
  await h.tick(5000);
  assert.equal(h.stored()[0]?.state, "sending", "recorded as sending before the transport call");
  const relaunched = h.crash();
  relaunched.recover();
  await h.settle();
  assert.deepEqual(h.attempts, ["m1"], "no blind resend of a maybe-sent message");
  const failed = relaunched.failed();
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.ambiguous, true);
  assert.match(failed[0]?.error ?? "", /check Sent/);
  release?.();
  await h.settle();
});

test("kill after accept, before the delete persist: ambiguous on relaunch, still one accept", async () => {
  let failDeletes = true;
  const h = harness({
    failSave: (_n, records) => failDeletes && records.length === 0,
  });
  h.outbox.enqueue(payload(), 0);
  await h.outbox.flushAll();
  assert.deepEqual(h.accepted, ["m1"]);
  assert.deepEqual(h.results.map((r) => r.status), ["sent"], "the user saw Sent");
  assert.equal(h.stored()[0]?.state, "sending", "disk still holds the sending row");
  failDeletes = false;
  const relaunched = h.crash();
  relaunched.recover();
  await h.settle();
  assert.deepEqual(h.attempts, ["m1"], "never resent");
  assert.equal(relaunched.failed()[0]?.ambiguous, true);
});

test("persist retry clears the stale sending row without a relaunch", async () => {
  let failDeletes = true;
  const h = harness({ failSave: (_n, records) => failDeletes && records.length === 0 });
  h.outbox.enqueue(payload(), 0);
  await h.outbox.flushAll();
  assert.equal(h.stored().length, 1);
  failDeletes = false;
  await h.tick(1000); // first persist-retry timer
  assert.deepEqual(h.stored(), [], "background retry settled the delete");
  const relaunched = h.crash();
  relaunched.recover();
  await h.settle();
  assert.deepEqual(relaunched.failed(), [], "no spurious ambiguous record");
  assert.deepEqual(h.attempts, ["m1"]);
});

test("offline queue + relaunch: queued offline mail drains on recovery, once", async () => {
  let online = false;
  const h = harness({
    transport: async (item) => {
      if (!online) throw new Error("fetch failed (ENOTFOUND)");
      h.accepted.push(item.optimisticMessage.id);
      return { conversationID: "t1" };
    },
  });
  h.outbox.enqueue(payload(), 5000);
  await h.tick(5000);
  assert.equal(h.results[0]?.status, "offline");
  assert.equal(h.stored()[0]?.state, "queued");
  online = true;
  const relaunched = h.crash(); // relaunch before the retry timer fires
  relaunched.recover();
  await h.settle();
  assert.deepEqual(h.accepted, ["m1"]);
  assert.deepEqual(h.stored(), []);
});

test("quit flush during the buffer sends now; quit flush also waits for in-flight sends", async () => {
  const h = harness();
  h.outbox.enqueue(payload("m1"), 5000);
  h.outbox.enqueue(payload("m2"), 5000);
  await h.outbox.flushAll();
  assert.deepEqual(h.accepted, ["m1", "m2"]);

  // A send already mid-transport when quit starts: flushAll must not return
  // until it lands, or quit kills it into the ambiguous state.
  let release: (() => void) | undefined;
  const slow = harness({
    transport: async (item) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      slow.accepted.push(item.optimisticMessage.id);
      return { conversationID: "t1" };
    },
  });
  slow.outbox.enqueue(payload(), 0);
  await slow.tick(0); // attempt starts, transport hangs
  let flushed = false;
  const flushing = slow.outbox.flushAll().then(() => {
    flushed = true;
  });
  await slow.settle();
  assert.equal(flushed, false, "flush waits for the in-flight send");
  release?.();
  await flushing;
  assert.equal(flushed, true);
  assert.deepEqual(slow.accepted, ["m1"]);
});

// ---------- Undo / enqueue races ----------

test("undo races: before deadline wins, at/after deadline and mid-transport lose, double undo is safe", async () => {
  const h = harness();
  h.outbox.enqueue(payload(), 5000);
  await h.tick(4999);
  assert.equal(h.outbox.cancel("m1"), true);
  assert.equal(h.outbox.cancel("m1"), false, "second undo is a no-op");
  await h.tick(10_000);
  assert.deepEqual(h.accepted, []);

  const h2 = harness();
  h2.outbox.enqueue(payload(), 5000);
  await h2.tick(5000); // deadline fires, send lands
  assert.equal(h2.outbox.cancel("m1"), false);
  assert.deepEqual(h2.accepted, ["m1"]);

  let release: (() => void) | undefined;
  const h3 = harness({
    transport: async (item) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      h3.accepted.push(item.optimisticMessage.id);
      return { conversationID: "t1" };
    },
  });
  h3.outbox.enqueue(payload(), 0);
  await h3.tick(0);
  assert.equal(h3.outbox.cancel("m1"), false, "mid-transport is too late");
  release?.();
  await h3.settle();
  assert.deepEqual(h3.accepted, ["m1"]);
});

test("undo whose persist fails reports false and the send still goes out once", async () => {
  let failNext = false;
  const h = harness({
    failSave: () => {
      const fail = failNext;
      failNext = false;
      return fail;
    },
  });
  h.outbox.enqueue(payload(), 5000);
  failNext = true; // the cancel delete cannot be persisted
  assert.equal(h.outbox.cancel("m1"), false, "no false undo");
  await h.tick(5000);
  assert.deepEqual(h.accepted, ["m1"]);
  assert.deepEqual(h.stored(), []);
});

test("double-enqueue: queued/sending ids reject, failed ids may be reused, invalid payloads throw", async () => {
  const h = harness({
    transport: async () => {
      throw new Error("Gmail API error (400): Invalid recipient");
    },
  });
  h.outbox.enqueue(payload(), 5000);
  assert.throws(() => h.outbox.enqueue(payload(), 5000), /already queued/);
  await h.tick(5000);
  assert.equal(h.outbox.failed().length, 1);
  h.outbox.enqueue(payload(), 5000); // reuse after definite failure is the retry path
  assert.equal(h.outbox.list()[0]?.state, "queued");
  assert.throws(
    () => h.outbox.enqueue({ ...payload("x"), optimisticMessage: undefined as never }, 0),
    /no id/,
  );
});

// ---------- Storage failures at each persist ----------

test("storage failure at the sending-state persist: never sends, retries, then sends once", async () => {
  let failSending = true;
  const h = harness({
    failSave: (_n, records) => failSending && records.some((r) => r.state === "sending"),
  });
  h.outbox.enqueue(payload(), 0);
  await h.outbox.flushAll();
  assert.deepEqual(h.attempts, [], "never send what could not be recorded as sending");
  assert.equal(h.results[0]?.status, "offline");
  assert.ok((h.results[0]?.deadline ?? 0) > h.now(), "offline result carries the retry deadline");
  failSending = false;
  await h.tick(60_000);
  assert.deepEqual(h.accepted, ["m1"]);
});

test("storage failure at the failed-state persist: record survives in memory, retry persists it", async () => {
  let failFailed = true;
  const h = harness({
    transport: async () => {
      throw new Error("Gmail API error (400): Invalid recipient");
    },
    failSave: (_n, records) => failFailed && records.some((r) => r.state === "failed"),
  });
  h.outbox.enqueue(payload(), 0);
  await h.outbox.flushAll();
  assert.equal(h.outbox.failed().length, 1, "draft restore still possible this launch");
  assert.equal(h.stored()[0]?.state, "sending", "disk is stale until the retry lands");
  failFailed = false;
  await h.tick(1000);
  assert.equal(h.stored()[0]?.state, "failed");
});

test("storage failure at ack: background retry forgets the record", async () => {
  let failEmpty = false;
  const h = harness({
    transport: async () => {
      throw new Error("Gmail API error (400): Invalid recipient");
    },
    failSave: (_n, records) => failEmpty && records.length === 0,
  });
  h.outbox.enqueue(payload(), 0);
  await h.outbox.flushAll();
  assert.equal(h.outbox.failed().length, 1);
  failEmpty = true;
  h.outbox.ack("m1");
  assert.equal(h.outbox.list().length, 0);
  failEmpty = false;
  await h.tick(1000);
  assert.deepEqual(h.stored(), []);
});

test("load failure does not masquerade as an empty queue", async () => {
  const h = harness({ failLoadTimes: 1 });
  h.seed([record("m1", "queued")]);
  assert.throws(() => h.outbox.list(), /database is locked/);
  const relaunched = h.crash();
  relaunched.recover();
  await h.settle();
  assert.deepEqual(h.accepted, ["m1"], "the queued send survived the failed load");
});

test("clear during an in-flight send: no result, no resurrection, new queue unaffected", async () => {
  let release: (() => void) | undefined;
  let fail = false;
  const h = harness({
    transport: async (item) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (fail) throw new Error("fetch failed (ENOTFOUND)");
      h.accepted.push(item.optimisticMessage.id);
      return { conversationID: "t1" };
    },
  });
  h.outbox.enqueue(payload("old"), 0);
  await h.tick(0);
  h.outbox.clear(); // sign-out mid-send
  release?.();
  await h.settle();
  assert.equal(h.results.length, 0, "the old account's outcome is not reported into the new one");
  assert.deepEqual(h.stored(), []);
  h.outbox.enqueue(payload("new"), 0);
  await h.tick(0);
  release?.();
  await h.settle();
  assert.deepEqual(h.results.map((r) => r.id), ["new"]);

  // Same, but the in-flight send fails offline after the clear: it must not
  // re-arm a retry for the old account.
  fail = true;
  h.outbox.enqueue(payload("old2"), 0);
  await h.tick(0);
  h.outbox.clear();
  release?.();
  await h.settle();
  await h.tick(120_000);
  assert.deepEqual(h.attempts, ["old", "new", "old2"], "no retry after clear");
});

test("a throwing result listener cannot strand the record", async () => {
  const h = harness({
    onResult: () => {
      throw new Error("renderer gone");
    },
  });
  h.outbox.enqueue(payload(), 0);
  await h.outbox.flushAll();
  assert.deepEqual(h.accepted, ["m1"]);
  assert.deepEqual(h.stored(), []);
});

// ---------- Corrupt / malformed persisted state ----------

test("corrupt outbox file is quarantined; wrong-shape JSON too", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-send-faults-"));
  try {
    const file = path.join(dir, "send-outbox.json");
    const storage = fileSendOutboxStorage(() => file);
    for (const raw of ["{corrupt", '{"records":{"m1":{}}}', "[]", ""]) {
      fs.writeFileSync(file, raw);
      assert.deepEqual(storage.load(), [], `raw=${JSON.stringify(raw)}`);
      assert.equal(fs.existsSync(file), false, "damaged file moved aside, not overwritten in place");
    }
    assert.ok(fs.readdirSync(dir).filter((name) => name.includes(".corrupt-")).length >= 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("malformed records normalize instead of wedging the queue", async () => {
  const h = harness();
  h.seed([
    record("good", "queued"),
    { ...record("bad-state", "queued"), state: "weird" as never },
    { ...record("no-deadline", "queued"), deadline: Number.NaN, attempts: Number.NaN },
    { ...record("mismatch", "queued"), id: "other-id" },
    { id: "no-payload" } as QueuedSendRecord,
    record("good", "queued"), // duplicate id: last wins, one send
  ]);
  const relaunched = h.crash();
  relaunched.recover();
  await h.settle();
  assert.deepEqual([...h.accepted].sort(), ["good", "mismatch", "no-deadline"]);
  const failed = relaunched.failed();
  assert.deepEqual(failed.map((r) => r.id), ["bad-state"]);
  assert.equal(failed[0]?.ambiguous, true, "unrecognizable state is treated as maybe-sent");
});

// ---------- Offline backoff ----------

test("offline backoff doubles from 5s to a 60s cap, jitter only downward", () => {
  const nominal = [1, 2, 3, 4, 5, 6, 20].map((attempts) => offlineRetryDelayMs(attempts, 5000, () => 1));
  assert.deepEqual(nominal, [5000, 10000, 20000, 40000, 60000, 60000, 60000]);
  for (let i = 0; i < 1000; i += 1) {
    const delay = offlineRetryDelayMs(3, 5000, Math.random);
    assert.ok(delay >= 15000 && delay <= 20000, `jitter bounds: ${delay}`);
  }
});

test("offline retries keep the mail queued with growing deadlines until it drains", async () => {
  let online = false;
  const h = harness({
    transport: async (item) => {
      if (!online) throw new Error("getaddrinfo EAI_AGAIN gmail.googleapis.com");
      h.accepted.push(item.optimisticMessage.id);
      return { conversationID: "t1" };
    },
  });
  h.outbox.enqueue(payload(), 5000);
  const deadlines: number[] = [];
  for (const wait of [5000, 5000, 10000, 20000]) {
    await h.tick(wait);
    const offline = h.results.at(-1);
    assert.equal(offline?.status, "offline");
    deadlines.push((offline?.deadline ?? 0) - h.now());
    assert.equal(h.outbox.list()[0]?.state, "queued", "never lost, never failed while offline");
  }
  assert.deepEqual(deadlines, [5000, 10000, 20000, 40000]);
  online = true;
  await h.tick(40000);
  assert.deepEqual(h.accepted, ["m1"]);
  assert.deepEqual(h.stored(), []);
});

// ---------- Flush parallelism / ordering ----------

test("flushAll parallelizes across conversations, serializes within one, bounds concurrency", async () => {
  let concurrent = 0;
  let maxConcurrent = 0;
  const order: string[] = [];
  const h = harness({
    transport: async (item) => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((resolve) => setTimeout(resolve, 5));
      concurrent -= 1;
      order.push(item.optimisticMessage.id);
      h.accepted.push(item.optimisticMessage.id);
      return { conversationID: item.optimisticConversationID };
    },
  });
  for (let i = 0; i < 12; i += 1) h.outbox.enqueue(payload(`m${i}`, `t${i}`), 60_000);
  await h.outbox.flushAll();
  assert.equal(h.accepted.length, 12);
  assert.ok(maxConcurrent > 1 && maxConcurrent <= 4, `bounded parallelism, saw ${maxConcurrent}`);

  const same = harness({
    transport: async (item) => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      same.accepted.push(item.optimisticMessage.id);
      return { conversationID: "t1" };
    },
  });
  for (let i = 0; i < 6; i += 1) same.outbox.enqueue(payload(`s${i}`, "t1"), 60_000);
  await same.outbox.flushAll();
  assert.deepEqual(same.accepted, ["s0", "s1", "s2", "s3", "s4", "s5"], "same-thread order preserved");
});

test("recover bounds its concurrency the same way", async () => {
  let concurrent = 0;
  let maxConcurrent = 0;
  const h = harness({
    transport: async (item) => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((resolve) => setTimeout(resolve, 5));
      concurrent -= 1;
      h.accepted.push(item.optimisticMessage.id);
      return { conversationID: item.optimisticConversationID };
    },
  });
  h.seed(Array.from({ length: 12 }, (_, i) => ({ ...record(`m${i}`, "queued"), payload: payload(`m${i}`, `t${i}`) })));
  const relaunched = h.crash();
  relaunched.recover();
  await relaunched.flushAll(); // joins the recovery flush
  assert.equal(h.accepted.length, 12);
  assert.ok(maxConcurrent <= 4, `recover concurrency bounded, saw ${maxConcurrent}`);
});

test("one offline record does not block the rest of a flush", async () => {
  const h = harness({
    transport: async (item) => {
      if (item.optimisticMessage.id === "off") throw new Error("fetch failed (ENOTFOUND)");
      h.accepted.push(item.optimisticMessage.id);
      return { conversationID: item.optimisticConversationID };
    },
  });
  h.outbox.enqueue(payload("off", "t1"), 60_000);
  h.outbox.enqueue(payload("ok1", "t2"), 60_000);
  h.outbox.enqueue(payload("ok2", "t1"), 60_000);
  await h.outbox.flushAll();
  assert.deepEqual([...h.accepted].sort(), ["ok1", "ok2"]);
  assert.deepEqual(h.outbox.list().map((r) => r.id), ["off"], "offline mail stays queued");
});

// ---------- Instrumentation ----------

test("send log lines are timestamped, staged, and carry the id", async () => {
  const lines: string[] = [];
  const h = harness({ log: (line) => lines.push(line) });
  h.outbox.enqueue(payload(), 1000);
  await h.tick(1000);
  const stages = lines.map((line) => /stage=([\w.-]+)/.exec(line)?.[1]);
  for (const stage of ["enqueue.durable", "deadline.fire", "attempt.start", "attempt.transport", "attempt.sent", "result"]) {
    assert.ok(stages.includes(stage), `missing stage ${stage}: ${lines.join("\n")}`);
  }
  for (const line of lines) assert.match(line, /^\[z8l-send\] t=\d{4}-\d{2}-\d{2}T[\d:.]+Z stage=/);
  assert.ok(lines.some((line) => line.includes("id=m1") && line.includes("persistMs=")));
});

// ---------- Property-style sweep ----------

test("randomized crash/undo/offline sweep: zero lost, zero duplicates (300 runs)", async () => {
  // Seeded PRNG so a failure reproduces exactly.
  let seedState = 0x2f6e2b1;
  const rand = () => {
    seedState = (seedState * 1103515245 + 12345) % 2147483648;
    return seedState / 2147483648;
  };
  for (let run = 0; run < 300; run += 1) {
    let online = rand() > 0.3;
    const definiteFail = new Set<string>();
    const h = harness({
      transport: async (item) => {
        const id = item.optimisticMessage.id;
        if (definiteFail.has(id)) throw new Error("Gmail API error (400): Invalid recipient");
        if (!online) throw new Error("fetch failed (ENOTFOUND)");
        h.accepted.push(id);
        return { conversationID: item.optimisticConversationID };
      },
    });
    const ids = ["a", "b", "c"];
    const cancelled = new Set<string>();
    for (const id of ids) {
      if (rand() > 0.2) h.outbox.enqueue(payload(id, `t-${id}`), 5000);
      if (rand() > 0.85) definiteFail.add(id);
    }
    for (let step = 0; step < 6; step += 1) {
      const action = rand();
      if (action < 0.3) {
        const id = ids[Math.floor(rand() * ids.length)]!;
        if (h.outbox.cancel(id)) cancelled.add(id);
      } else if (action < 0.5) {
        h.crash().recover();
        await h.settle();
      } else if (action < 0.65) {
        online = !online;
      } else if (action < 0.8) {
        await h.outbox.flushAll();
      }
      await h.tick(Math.floor(rand() * 70_000));
    }
    // Drain: go online, relaunch, flush, let retries fire.
    online = true;
    h.crash().recover();
    await h.settle();
    await h.outbox.flushAll();
    await h.tick(120_000);
    await h.outbox.flushAll();

    const acceptedCounts = new Map<string, number>();
    for (const id of h.accepted) acceptedCounts.set(id, (acceptedCounts.get(id) ?? 0) + 1);
    for (const [id, count] of acceptedCounts) {
      assert.equal(count, 1, `run ${run}: ${id} accepted ${count} times`);
      assert.ok(!cancelled.has(id), `run ${run}: cancelled ${id} still sent`);
    }
    // Zero lost: every enqueued, uncancelled id either sent or is a failed
    // record awaiting draft restore. Nothing may remain queued once online.
    const failedIDs = new Set(h.outbox.failed().map((r) => r.id));
    for (const record of h.outbox.list()) {
      assert.equal(record.state, "failed", `run ${run}: ${record.id} left in ${record.state} after drain`);
    }
    for (const id of ids) {
      if (cancelled.has(id)) continue;
      const enqueued = h.attempts.includes(id) || failedIDs.has(id) || acceptedCounts.has(id);
      if (!enqueued) continue; // never enqueued this run
      assert.ok(
        acceptedCounts.has(id) || failedIDs.has(id),
        `run ${run}: ${id} lost (accepted=${[...acceptedCounts.keys()]}, failed=${[...failedIDs]})`,
      );
    }
  }
});
