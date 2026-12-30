/**
 * In-memory int8 vector matrix and brute-force scan (plan §4.4). Vectors are L2-normalized floats
 * quantized with round(x * 127), so an int8 dot product ranks like cosine similarity.
 */

/** Default (bge-small) width. The Labs larger model is 768; VectorMatrix takes its dims from the selected model. */
export const DIMS = 384;

export function quantize(vector: Float32Array | number[]): Int8Array {
  const out = new Int8Array(vector.length);
  for (let i = 0; i < vector.length; i++) {
    const v = Math.round((vector[i] as number) * 127);
    out[i] = v > 127 ? 127 : v < -127 ? -127 : v;
  }
  return out;
}

export function int8FromBlob(blob: Uint8Array): Int8Array {
  return new Int8Array(blob.buffer, blob.byteOffset, blob.byteLength);
}

export function blobFromInt8(vector: Int8Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}

export type VectorHit = { id: number; score: number };

/** Fixed-size min-heap of the best `k` scores. */
class TopK {
  private readonly ids: Float64Array;
  private readonly scores: Float64Array;
  size = 0;
  private readonly k: number;
  constructor(k: number) {
    this.k = k;
    this.ids = new Float64Array(k);
    this.scores = new Float64Array(k);
  }
  get min(): number {
    return this.size < this.k ? -Infinity : this.scores[0]!;
  }
  push(id: number, score: number): void {
    if (this.size < this.k) {
      let i = this.size++;
      this.ids[i] = id;
      this.scores[i] = score;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.scores[p]! <= this.scores[i]!) break;
        this.swap(i, p);
        i = p;
      }
      return;
    }
    if (score <= this.scores[0]!) return;
    this.ids[0] = id;
    this.scores[0] = score;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < this.size && this.scores[l]! < this.scores[m]!) m = l;
      if (r < this.size && this.scores[r]! < this.scores[m]!) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
  }
  private swap(a: number, b: number): void {
    const id = this.ids[a]!;
    const s = this.scores[a]!;
    this.ids[a] = this.ids[b]!;
    this.scores[a] = this.scores[b]!;
    this.ids[b] = id;
    this.scores[b] = s;
  }
  sorted(): VectorHit[] {
    const out: VectorHit[] = [];
    for (let i = 0; i < this.size; i++) out.push({ id: this.ids[i]!, score: this.scores[i]! });
    return out.sort((a, b) => b.score - a.score);
  }
}

export class VectorMatrix {
  readonly dims: number;
  private data: Int8Array;
  private ids: Float64Array;
  private rowOf = new Map<number, number>();
  count = 0;

  constructor(dims = DIMS, capacity = 1024) {
    this.dims = dims;
    this.data = new Int8Array(capacity * dims);
    this.ids = new Float64Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  has(id: number): boolean {
    return this.rowOf.has(id);
  }

  private grow(min: number): void {
    let capacity = this.ids.length;
    while (capacity < min) capacity *= 2;
    if (capacity === this.ids.length) return;
    const data = new Int8Array(capacity * this.dims);
    data.set(this.data.subarray(0, this.count * this.dims));
    const ids = new Float64Array(capacity);
    ids.set(this.ids.subarray(0, this.count));
    this.data = data;
    this.ids = ids;
  }

  upsert(id: number, vector: Int8Array): void {
    if (vector.length !== this.dims) return;
    let row = this.rowOf.get(id);
    if (row === undefined) {
      this.grow(this.count + 1);
      row = this.count++;
      this.rowOf.set(id, row);
      this.ids[row] = id;
    }
    this.data.set(vector, row * this.dims);
  }

  remove(id: number): void {
    const row = this.rowOf.get(id);
    if (row === undefined) return;
    const last = this.count - 1;
    if (row !== last) {
      const lastId = this.ids[last]!;
      this.data.copyWithin(row * this.dims, last * this.dims, (last + 1) * this.dims);
      this.ids[row] = lastId;
      this.rowOf.set(lastId, row);
    }
    this.rowOf.delete(id);
    this.count = last;
  }

  clear(): void {
    this.rowOf.clear();
    this.count = 0;
  }

  /** Top `k` rows by int8 dot product. `allow` restricts the scan to filtered chunk ids. */
  scan(query: Int8Array, k: number, allow?: Set<number> | null): VectorHit[] {
    const dims = this.dims;
    const data = this.data;
    const top = new TopK(Math.max(1, k));
    const q = query;
    for (let row = 0; row < this.count; row++) {
      const id = this.ids[row]!;
      if (allow && !allow.has(id)) continue;
      const base = row * dims;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      const unrolled = dims - (dims % 4);
      for (let d = 0; d < unrolled; d += 4) {
        s0 += data[base + d]! * q[d]!;
        s1 += data[base + d + 1]! * q[d + 1]!;
        s2 += data[base + d + 2]! * q[d + 2]!;
        s3 += data[base + d + 3]! * q[d + 3]!;
      }
      for (let d = unrolled; d < dims; d++) s0 += data[base + d]! * q[d]!;
      const score = (s0 + s1 + s2 + s3) | 0;
      if (score > top.min) top.push(id, score);
    }
    return top.sorted();
  }
}
