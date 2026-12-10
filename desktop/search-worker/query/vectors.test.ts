import assert from "node:assert/strict";
import test from "node:test";
import { quantize, VectorMatrix, DIMS } from "./vectors.ts";
import { rrf } from "./rrf.ts";

/** Deterministic pseudo-random unit vectors (xorshift), for the synthetic 100k-chunk index. */
export function syntheticVectors(count: number, dims = DIMS, seed = 42): Int8Array[] {
  let s = seed >>> 0 || 1;
  const rand = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0xffffffff - 0.5;
  };
  const out: Int8Array[] = [];
  for (let i = 0; i < count; i++) {
    const v = new Float32Array(dims);
    let norm = 0;
    for (let d = 0; d < dims; d++) {
      v[d] = rand();
      norm += v[d]! * v[d]!;
    }
    norm = Math.sqrt(norm);
    for (let d = 0; d < dims; d++) v[d] = v[d]! / norm;
    out.push(quantize(v));
  }
  return out;
}

test("int8 scan returns the exact vector first and respects the allow-list", () => {
  const vectors = syntheticVectors(500, DIMS, 7);
  const m = new VectorMatrix();
  vectors.forEach((v, i) => m.upsert(i + 1, v));
  const hits = m.scan(vectors[41]!, 5);
  assert.equal(hits[0]!.id, 42);
  const allow = new Set([10, 20, 30]);
  assert.deepEqual(new Set(m.scan(vectors[41]!, 5, allow).map((h) => h.id)), allow);
});

test("remove and upsert keep ids consistent", () => {
  const vectors = syntheticVectors(10, DIMS, 3);
  const m = new VectorMatrix(DIMS, 2);
  vectors.forEach((v, i) => m.upsert(i + 1, v));
  m.remove(1);
  m.remove(5);
  assert.equal(m.size, 8);
  assert.equal(m.scan(vectors[0]!, 1)[0]!.id !== 1, true);
  assert.equal(m.scan(vectors[9]!, 1)[0]!.id, 10);
  m.upsert(10, vectors[2]!);
  assert.equal(m.scan(vectors[2]!, 2).some((h) => h.id === 10), true);
});

test("RRF weights fts 1.0 and vectors 0.8, so a both-list hit wins", () => {
  const fused = rrf([1, 2, 3], [3, 4, 5]);
  assert.equal(fused[0]!.id, 3);
  assert.equal(fused[0]!.fts && fused[0]!.vec, true);
  assert.ok(fused.find((f) => f.id === 1)!.score > fused.find((f) => f.id === 4)!.score);
});

test("synthetic 100k × 384 scan (records p95; the Mac target is < 50 ms)", { skip: process.env.Z8L_SEARCH_PERF !== "1" }, () => {
  const vectors = syntheticVectors(100_000);
  const m = new VectorMatrix(DIMS, 100_000);
  vectors.forEach((v, i) => m.upsert(i + 1, v));
  const times: number[] = [];
  for (let i = 0; i < 50; i++) {
    const t = performance.now();
    m.scan(vectors[(i * 997) % vectors.length]!, 200);
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)]!;
  console.log(`[perf] 100k scan p50 ${times[25]!.toFixed(1)} ms p95 ${p95.toFixed(1)} ms`);
  assert.ok(p95 < 200);
});
