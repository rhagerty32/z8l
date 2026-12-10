/**
 * Query-latency benchmark (plan §9): a synthetic index on disk, the real query path (FTS5 + model
 * query embedding + int8 scan + RRF + grouping), 100 runs per query mix. Document vectors are random
 * (scan cost is the same as real ones); query vectors come from the real model when
 * Z8L_TEST_MODEL_DIR is set, otherwise the run is exact-only.
 *
 *   Z8L_TEST_MODEL_DIR=… npm run bench:search -- --threads 30000
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openWriteDb, openReadDb } from "../db/open.ts";
import { IndexStore } from "../index/store.ts";
import { threadToDocs } from "../index/emailChunks.ts";
import { QueryEngine } from "../query/engine.ts";
import { Embedder } from "../embed/embedder.ts";
import { MODEL_DIMS } from "../embed/model.ts";
import { thread, ACCOUNT } from "../test/fixtures.ts";
import { LABELS } from "../test/harness.ts";

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const THREADS = arg("threads", 30_000);
const RUNS = arg("runs", 100);

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
const syllables = ["ka", "lo", "mi", "ra", "te", "su", "vo", "ne", "pa", "di", "go", "re", "an", "el", "or", "ust"];
const vocab = Array.from({ length: 6000 }, () => Array.from({ length: 2 + Math.floor(rand() * 3) }, () => pick(syllables)).join(""));
const english = "the a we to and for on in with your our this that meeting invoice garage parking lot permit camera quote contract revenue share fee terms schedule payment operator hardware LPR enforcement rate customer".split(" ");
const people = ["Carly <carly@epgs.com>", "Dean <dean@ops.com>", "Ashley <ashley@epgs.com>", "Lorenzo <lorenzo@naples.com>", "Billing <billing@vendor.com>", "Linear <notifications@linear.app>"];
const words = (n: number) => Array.from({ length: n }, () => (rand() < 0.35 ? pick(english) : pick(vocab))).join(" ");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-bench-"));
const file = path.join(dir, "index-bench.sqlite");
const db = openWriteDb(file, ACCOUNT);
const store = new IndexStore(db, ACCOUNT);
const t0 = performance.now();
for (let t = 0; t < THREADS; t++) {
  const messages = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, m) => ({
    id: `m${t}-${m}`,
    from: pick(people),
    subject: `${pick(english)} ${words(4)}`,
    body: words(120 + Math.floor(rand() * 500)),
    date: new Date(Date.UTC(2024, 0, 1) + t * 3_600_000 + m * 60_000).toUTCString(),
    labels: rand() < 0.03 ? ["TRASH"] : ["INBOX"],
  }));
  if (t === 7) messages[0]!.body = "We'd like to revisit the revenue share before signing; 70/30 feels high for the operator. " + messages[0]!.body;
  if (t === 11) messages[0]!.subject = "SPOT-2592 citation bug";
  store.upsertThread(threadToDocs(thread(`t${t}`, messages), ACCOUNT, LABELS));
}
const built = performance.now() - t0;
// Random unit-ish int8 vectors for every chunk.
for (;;) {
  const batch = store.unembedded(5000);
  if (!batch.length) break;
  store.setVectors(
    batch.map((b) => {
      const v = new Int8Array(MODEL_DIMS);
      for (let d = 0; d < MODEL_DIMS; d++) v[d] = Math.round((rand() * 2 - 1) * 20);
      return { id: b.id, vector: v };
    }),
  );
}
const counts = store.counts();
const read = openReadDb(file);
const engine = new QueryEngine(read, [ACCOUNT]);
const modelDir = process.env.Z8L_TEST_MODEL_DIR;
if (modelDir) engine.embedder = await Embedder.load(modelDir, { threads: 1 });
const tl = performance.now();
engine.loadAllVectors();
const loadMs = performance.now() - tl;

const queries = [
  "revenue share", "profit split on the garage", "camera pricing", "who asked about LPR enforcement", "parking permit schedule",
  '"revenue share"', "SPOT-2592", "from:carly invoice", "subject:quote", "has:attachment contract", "in:trash meeting", "-invoice payment terms",
  "operator fee terms", "hardware quote", "revenu",
];
const exact: number[] = [];
const perQuery: Record<string, number[]> = {};
const final: number[] = [];
const embed: number[] = [];
const scan: number[] = [];
for (let r = 0; r < RUNS; r++) {
  for (const q of queries) {
    let exactMs = 0;
    const timings = await engine.run(q, {
      limit: 50,
      emit: (stage, _hits, tookMs) => {
        if (stage === "exact") exactMs = tookMs;
      },
    });
    exact.push(exactMs);
    (perQuery[q] ??= []).push(exactMs);
    if (timings) {
      final.push(timings.total);
      if (timings.embed) embed.push(timings.embed);
      if (timings.scan) scan.push(timings.scan);
    }
  }
}
const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};
const row = (name: string, xs: number[]) => `${name.padEnd(8)} n=${String(xs.length).padEnd(5)} p50 ${pct(xs, 50).toFixed(1).padStart(6)} ms  p95 ${pct(xs, 95).toFixed(1).padStart(6)} ms  max ${pct(xs, 100).toFixed(1).padStart(6)} ms`;
console.log(`index: ${counts.threadsIndexed} threads, ${counts.chunksTotal} chunks (${counts.chunksEmbedded} with vectors), built in ${(built / 1000).toFixed(1)} s; vectors loaded in ${loadMs.toFixed(0)} ms; model ${modelDir ? "on" : "off"}`);
console.log(`file: ${(fs.statSync(file).size / 1e6).toFixed(0)} MB on disk`);
console.log(row("exact", exact));
console.log(row("final", final));
console.log(row("embed", embed));
console.log(row("scan", scan));
if (process.argv.includes("--per-query")) for (const [q, xs] of Object.entries(perQuery)) console.log(row("exact", xs), " ", q);
if (process.argv.includes("--keep")) console.log(`kept: ${file}`);
else fs.rmSync(dir, { recursive: true, force: true });
