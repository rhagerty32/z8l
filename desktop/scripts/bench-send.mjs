// Send-pipeline benchmark: fake transport only, no network, no real mail.
//
//   npm run bench:send            (builds electron-dist first)
//   node scripts/bench-send.mjs   (after a build)
//
// Measures the post-buffer stages of electron/sendOutbox.ts:
//   enqueue persist        enqueue() call -> durable record (composer may close)
//   deadline->attempt      deadline timer fire -> attempt start (transport entry
//                          minus the sending-state persist, reported separately)
//   attempt->transport     flushAll() trigger -> transport call (incl. persist)
//   transport->result      transport resolve -> onResult event (incl. delete persist)
//   persist (memory/file)  one storage.save() of the whole record set
//   flushAll x8            quit flush of 8 queued sends, 20ms fake transport,
//                          distinct conversations vs one conversation
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { SendOutbox, fileSendOutboxStorage } from "../electron-dist/sendOutbox.js";

const RUNS = Number(process.env.Z8L_BENCH_RUNS ?? 300);

function payload(id, conversationID = "t1", bodyBytes = 2_000) {
  return {
    kind: "reply",
    optimisticConversationID: conversationID,
    optimisticMessage: {
      id,
      conversationID,
      from: "me@x.com",
      sentAt: "2026-12-20T12:00:00.000Z",
      body: "x".repeat(bodyBytes),
      recipientEmails: ["a@x.com"],
      attachments: [],
    },
    to: ["a@x.com"],
    cc: [],
    bcc: [],
    subject: "Hi",
    text: "x".repeat(bodyBytes),
    attachments: [],
  };
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: sorted.at(-1) };
}

const rows = [];
function report(stage, samples) {
  const s = stats(samples);
  rows.push({ stage, ...s });
  console.log(
    `${stage.padEnd(38)} n=${String(s.n).padStart(4)}  p50=${s.p50.toFixed(3)}ms  p95=${s.p95.toFixed(3)}ms  max=${s.max.toFixed(3)}ms`,
  );
}

function memoryStorage(saveSamples) {
  let stored = [];
  return {
    load: () => structuredClone(stored),
    save: (records) => {
      const t0 = performance.now();
      stored = structuredClone(records);
      saveSamples?.push(performance.now() - t0);
    },
  };
}

async function benchEnqueue(storage, label, bodyBytes) {
  const samples = [];
  for (let i = 0; i < RUNS; i += 1) {
    const outbox = new SendOutbox(storage(), {
      send: async () => ({ conversationID: "t1" }),
      onResult: () => {},
    });
    const t0 = performance.now();
    outbox.enqueue(payload(`m${i}`, "t1", bodyBytes), 60_000);
    samples.push(performance.now() - t0);
    outbox.clear();
  }
  report(label, samples);
}

async function benchDeadlineToResult() {
  // Enqueue with a 5ms buffer; transport entry timestamps the attempt, the
  // result event timestamps settle. Deadline overshoot = entry - (enqueue+5ms)
  // minus the sending-state persist measured in attempt->transport below.
  const overshoot = [];
  const transportToResult = [];
  const deadlineToResult = [];
  for (let i = 0; i < RUNS; i += 1) {
    await new Promise((resolve) => {
      let transportAt = 0;
      let transportDoneAt = 0;
      const outbox = new SendOutbox(memoryStorage(), {
        send: async () => {
          transportAt = performance.now();
          transportDoneAt = performance.now();
          return { conversationID: "t1" };
        },
        onResult: () => {
          const now = performance.now();
          overshoot.push(transportAt - deadlineAt);
          transportToResult.push(now - transportDoneAt);
          deadlineToResult.push(now - deadlineAt);
          resolve();
        },
      });
      const t0 = performance.now();
      outbox.enqueue(payload(`m${i}`), 5);
      const deadlineAt = t0 + 5;
    });
  }
  report("deadline->transport entry (5ms buffer)", overshoot);
  report("transport resolve->result event", transportToResult);
  report("deadline->result event (0ms transport)", deadlineToResult);
}

async function benchAttemptToTransport(storage, label) {
  const samples = [];
  for (let i = 0; i < RUNS; i += 1) {
    await new Promise((resolve) => {
      let triggerAt = 0;
      const outbox = new SendOutbox(storage(), {
        send: async () => {
          samples.push(performance.now() - triggerAt);
          return { conversationID: "t1" };
        },
        onResult: () => resolve(),
      });
      outbox.enqueue(payload(`m${i}`), 60_000);
      triggerAt = performance.now();
      void outbox.flushAll();
    });
  }
  report(label, samples);
}

async function benchFlushAll(label, conversationFor) {
  const samples = [];
  const runs = 30;
  for (let i = 0; i < runs; i += 1) {
    const outbox = new SendOutbox(memoryStorage(), {
      send: async (item) => {
        await new Promise((r) => setTimeout(r, 20));
        return { conversationID: item.optimisticConversationID };
      },
      onResult: () => {},
    });
    for (let j = 0; j < 8; j += 1) outbox.enqueue(payload(`m${j}`, conversationFor(j)), 60_000);
    const t0 = performance.now();
    await outbox.flushAll();
    samples.push(performance.now() - t0);
  }
  report(label, samples);
}

// Outbox deadline timers are unref’d (Electron main stays alive on its own);
// keep this bench process alive while awaiting them.
const keepalive = setInterval(() => {}, 1_000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-bench-send-"));
try {
  console.log(`send bench: ${RUNS} runs/stage, fake transport, no mail sent`);
  await benchEnqueue(() => memoryStorage(), "enqueue persist (memory, 2KB body)", 2_000);
  await benchEnqueue(() => memoryStorage(), "enqueue persist (memory, 200KB body)", 200_000);
  await benchEnqueue(
    () => fileSendOutboxStorage(() => path.join(dir, "send-outbox.json")),
    "enqueue persist (file+fsync, 2KB body)",
    2_000,
  );
  await benchEnqueue(
    () => fileSendOutboxStorage(() => path.join(dir, "send-outbox.json")),
    "enqueue persist (file+fsync, 200KB body)",
    200_000,
  );
  await benchDeadlineToResult();
  await benchAttemptToTransport(() => memoryStorage(), "attempt->transport (memory persist)");
  await benchAttemptToTransport(
    () => fileSendOutboxStorage(() => path.join(dir, "send-outbox.json")),
    "attempt->transport (file+fsync persist)",
  );
  const saveSamples = [];
  const storage = memoryStorage(saveSamples);
  const outbox = new SendOutbox(storage, {
    send: async () => ({ conversationID: "t1" }),
    onResult: () => {},
  });
  for (let j = 0; j < 8; j += 1) outbox.enqueue(payload(`s${j}`, `t${j}`), 60_000);
  await outbox.flushAll();
  report("persist save() during 8-send flush (memory)", saveSamples);
  await benchFlushAll("flushAll x8, 20ms transport, 8 conversations", (j) => `t${j}`);
  await benchFlushAll("flushAll x8, 20ms transport, 1 conversation", () => "t1");
  console.log(JSON.stringify({ bench: "send", runs: RUNS, rows }));
} finally {
  clearInterval(keepalive);
  fs.rmSync(dir, { recursive: true, force: true });
}
