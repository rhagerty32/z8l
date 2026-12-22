import { createHash } from "node:crypto";
import fs from "node:fs";
import { gzip, gzipSync } from "fflate";
import { CHUNK_SIZE, b64url, fromB64url, type ManifestChunk, type ManifestFile } from "./protocol.js";

/**
 * Snapshot chunking. Chunks are 1 MB slices of the concatenated file bytes
 * (files in manifest order); each chunk's sha256 is over its plaintext slice
 * and the wire carries the gzip of that slice. The phone's `want` bitmap
 * marks missing chunks, so an interrupted transfer resumes where it stopped.
 */

export type SnapshotFileSource = { name: string; path: string };

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export class SnapshotChunks {
  readonly files: ManifestFile[] = [];
  readonly chunks: ManifestChunk[] = [];
  readonly totalBytes: number;
  private readonly sources: SnapshotFileSource[];
  private readonly sizes: number[] = [];

  /**
   * Reads every file once, sequentially, to hash files and chunks. Slices
   * are re-read from disk on demand when serving, so a several-hundred-MB
   * snapshot never sits in memory whole.
   */
  constructor(sources: SnapshotFileSource[], chunkSize: number = CHUNK_SIZE) {
    this.sources = sources;
    let chunkParts: Buffer[] = [];
    let chunkBytes = 0;
    let chunkFile = "";
    let chunkOffset = 0;
    const flushChunk = () => {
      if (chunkBytes === 0) return;
      const plain = chunkParts.length === 1 ? chunkParts[0]! : Buffer.concat(chunkParts);
      this.chunks.push({
        i: this.chunks.length,
        file: chunkFile,
        offset: chunkOffset,
        plainBytes: plain.length,
        sha256: sha256Hex(plain),
      });
      chunkParts = [];
      chunkBytes = 0;
    };
    let total = 0;
    // Global offset in the concatenated stream. Chunk `offset` is global
    // (phone validates contiguity across the whole stream), NOT per-file.
    let streamOffset = 0;
    for (const source of sources) {
      const size = fs.statSync(source.path).size;
      this.sizes.push(size);
      total += size;
      const fileHash = createHash("sha256");
      const fd = fs.openSync(source.path, "r");
      try {
        let offset = 0;
        while (offset < size) {
          const want = Math.min(chunkSize - chunkBytes, size - offset);
          const buf = Buffer.allocUnsafe(want);
          const read = fs.readSync(fd, buf, 0, want, offset);
          if (read <= 0) break;
          const slice = read === want ? buf : buf.subarray(0, read);
          fileHash.update(slice);
          if (chunkBytes === 0) {
            chunkFile = source.name;
            chunkOffset = streamOffset;
          }
          chunkParts.push(Buffer.from(slice));
          chunkBytes += slice.length;
          offset += slice.length;
          streamOffset += slice.length;
          if (chunkBytes === chunkSize) flushChunk();
        }
      } finally {
        fs.closeSync(fd);
      }
      this.files.push({ name: source.name, bytes: size, sha256: fileHash.digest("hex") });
    }
    flushChunk();
    this.totalBytes = total;
  }

  /** Plaintext slice for chunk i (may span a file boundary). */
  readChunkPlain(i: number): Buffer {
    const chunk = this.chunks[i];
    if (!chunk) throw new Error(`no chunk ${i}`);
    // Locate the chunk in the concatenated stream.
    let streamOffset = 0;
    for (let c = 0; c < i; c += 1) streamOffset += this.chunks[c]!.plainBytes;
    const out = Buffer.allocUnsafe(chunk.plainBytes);
    let written = 0;
    let fileStart = 0;
    for (let f = 0; f < this.sources.length && written < chunk.plainBytes; f += 1) {
      const size = this.sizes[f]!;
      const fileEnd = fileStart + size;
      const from = Math.max(streamOffset, fileStart);
      const to = Math.min(streamOffset + chunk.plainBytes, fileEnd);
      if (to > from) {
        const fd = fs.openSync(this.sources[f]!.path, "r");
        try {
          fs.readSync(fd, out, written, to - from, from - fileStart);
        } finally {
          fs.closeSync(fd);
        }
        written += to - from;
      }
      fileStart = fileEnd;
    }
    return out;
  }

  /** Gzip bytes for chunk i, ready for a kind-'C' frame body. */
  readChunkGzip(i: number): Uint8Array {
    return gzipSync(new Uint8Array(this.readChunkPlain(i)), { level: 6 });
  }

  /** Same gzip as readChunkGzip, off the main thread so the UI stays live. */
  readChunkGzipAsync(i: number): Promise<Uint8Array> {
    const plain = new Uint8Array(this.readChunkPlain(i));
    return new Promise((resolve, reject) => {
      gzip(plain, { level: 6 }, (error, data) => {
        if (error) reject(error);
        else resolve(data);
      });
    });
  }
}

/** Bitmap of missing chunks, b64url bitfield: bit i (LSB-first per byte) = chunk i missing. */
export function encodeMissingBitmap(totalChunks: number, present: ReadonlySet<number>): string {
  const bytes = new Uint8Array(Math.ceil(totalChunks / 8));
  for (let i = 0; i < totalChunks; i += 1) {
    if (!present.has(i)) bytes[i >> 3]! |= 1 << (i & 7);
  }
  return b64url(bytes);
}

export function decodeMissingBitmap(bitmap: string, totalChunks: number): number[] {
  const bytes = fromB64url(bitmap);
  const missing: number[] = [];
  for (let i = 0; i < totalChunks; i += 1) {
    const byte = bytes[i >> 3] ?? 0;
    if (byte & (1 << (i & 7))) missing.push(i);
  }
  return missing;
}
