import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "fflate";
import { SnapshotChunks, decodeMissingBitmap, encodeMissingBitmap } from "./chunks.js";

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function tempFiles(contents: [string, Buffer][]): { dir: string; sources: { name: string; path: string }[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-chunks-"));
  const sources = contents.map(([name, bytes], i) => {
    const file = path.join(dir, `f${i}`);
    fs.writeFileSync(file, bytes);
    return { name, path: file };
  });
  return { dir, sources };
}

test("manifest hashes files and chunks over the concatenated stream", () => {
  const a = Buffer.alloc(2500, 0x61);
  const b = Buffer.alloc(700, 0x62);
  const c = Buffer.alloc(0);
  const { sources } = tempFiles([
    ["mail.sqlite", a],
    ["settings.json", b],
    ["empty", c],
  ]);
  const chunks = new SnapshotChunks(sources, 1024);
  assert.equal(chunks.totalBytes, 3200);
  assert.deepEqual(
    chunks.files.map((f) => [f.name, f.bytes, f.sha256]),
    [
      ["mail.sqlite", 2500, sha256(a)],
      ["settings.json", 700, sha256(b)],
      ["empty", 0, sha256(c)],
    ],
  );
  // 3200 bytes in 1024-byte chunks: 3 full + 128 remainder, spanning files.
  assert.deepEqual(chunks.chunks.map((chunk) => chunk.plainBytes), [1024, 1024, 1024, 128]);
  const stream = Buffer.concat([a, b, c]);
  for (const chunk of chunks.chunks) {
    const plain = chunks.readChunkPlain(chunk.i);
    assert.equal(sha256(plain), chunk.sha256);
    const offset = chunks.chunks.slice(0, chunk.i).reduce((sum, x) => sum + x.plainBytes, 0);
    assert.deepEqual(plain, stream.subarray(offset, offset + chunk.plainBytes));
    // Wire form is gzip of the plaintext slice.
    assert.deepEqual(Buffer.from(gunzipSync(chunks.readChunkGzip(chunk.i))), plain);
  }
  // Chunk 2 starts inside mail.sqlite (offset 2048) and spans into settings.
  assert.equal(chunks.chunks[2]!.file, "mail.sqlite");
  assert.equal(chunks.chunks[2]!.offset, 2048);
});

test("reassembling chunks in order reproduces every file byte-for-byte", () => {
  const files: [string, Buffer][] = [
    ["mail.sqlite", Buffer.from("x".repeat(5000))],
    ["blobs/abc", Buffer.from(Array.from({ length: 333 }, (_, i) => i % 251))],
    ["settings.json", Buffer.from('{"uiSettings":{}}')],
  ];
  const { sources } = tempFiles(files);
  const chunks = new SnapshotChunks(sources, 1024);
  const stream = Buffer.concat(chunks.chunks.map((chunk) => chunks.readChunkPlain(chunk.i)));
  let offset = 0;
  for (const [name, bytes] of files) {
    assert.deepEqual(stream.subarray(offset, offset + bytes.length), bytes, name);
    offset += bytes.length;
  }
});

test("missing bitmap round-trips and supports resume subsets", () => {
  const total = 20;
  const present = new Set([0, 1, 2, 7, 8, 19]);
  const bitmap = encodeMissingBitmap(total, present);
  assert.deepEqual(
    decodeMissingBitmap(bitmap, total),
    Array.from({ length: total }, (_, i) => i).filter((i) => !present.has(i)),
  );
  // First transfer: nothing present, everything missing.
  assert.equal(decodeMissingBitmap(encodeMissingBitmap(total, new Set()), total).length, total);
  // Complete: nothing missing.
  const all = new Set(Array.from({ length: total }, (_, i) => i));
  assert.deepEqual(decodeMissingBitmap(encodeMissingBitmap(total, all), total), []);
});

test("chunk offsets are global and contiguous when chunks start in later files", () => {
  // Regression: offset was per-file, so a chunk starting in settings.json
  // restarted near 0 and the phone rejected the manifest as non-contiguous.
  const { sources } = tempFiles([
    ["mail.sqlite", Buffer.alloc(1500, 0x61)],
    ["empty", Buffer.alloc(0)],
    ["settings.json", Buffer.alloc(900, 0x62)],
    ["contact-notes.json", Buffer.alloc(10, 0x63)],
  ]);
  const chunks = new SnapshotChunks(sources, 1024);
  assert.deepEqual(chunks.chunks.map((c) => c.offset), [0, 1024, 2048]);
  assert.deepEqual(chunks.chunks.map((c) => c.plainBytes), [1024, 1024, 362]);
  let expected = 0;
  for (const c of chunks.chunks) {
    assert.equal(c.offset, expected);
    expected += c.plainBytes;
  }
  assert.equal(expected, chunks.totalBytes);
});
