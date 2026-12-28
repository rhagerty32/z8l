import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  IMAGE_CACHE_MAX_ENTRIES,
  IMAGE_CACHE_MAX_FILE_BYTES,
  IMAGE_CACHE_SCHEME,
  createImageDiskCache,
  imageCacheRequestURL,
  isAllowedImageMime,
  isCacheableImageURL,
  parseImageCacheRequest,
  readCappedBytes,
} from "./imageDiskCache.js";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "z8l-img-cache-"));
}

test("only http(s) image URLs and safe MIME types enter the cache", () => {
  assert.equal(isCacheableImageURL("https://cdn.example/a.png"), true);
  assert.equal(isCacheableImageURL("http://cdn.example/a.png"), true);
  assert.equal(isCacheableImageURL("javascript:alert(1)"), false);
  assert.equal(isCacheableImageURL("file:///etc/passwd"), false);
  assert.equal(isCacheableImageURL("data:image/png;base64,aaa"), false);
  assert.equal(isAllowedImageMime("image/png"), true);
  assert.equal(isAllowedImageMime("image/jpeg"), true);
  assert.equal(isAllowedImageMime("image/svg+xml"), false);
  assert.equal(isAllowedImageMime("text/html"), false);
});

test("a cache miss fetches once, then a hit serves the file and stored dimensions", async () => {
  const dir = tempDir();
  let fetches = 0;
  const cache = createImageDiskCache({
    dir,
    fetch: async () => {
      fetches += 1;
      return { bytes: PNG, mime: "image/png", width: 1, height: 1 };
    },
  });
  const url = "https://cdn.example/avatar.png";
  const miss = await cache.load(url);
  assert.equal(fetches, 1);
  assert.equal(miss?.mime, "image/png");
  assert.equal(miss?.width, 1);
  assert.equal(miss?.height, 1);
  const hit = await cache.load(url);
  assert.equal(fetches, 1);
  assert.equal(hit?.file, miss?.file);
  const local = imageCacheRequestURL(url);
  assert.match(local, new RegExp(`^${IMAGE_CACHE_SCHEME}://`));
  assert.equal(parseImageCacheRequest(local), url);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("privacy gating refuses a remote fetch and leaves no file behind", async () => {
  const dir = tempDir();
  let fetches = 0;
  const cache = createImageDiskCache({
    dir,
    allowRemote: () => false,
    fetch: async () => {
      fetches += 1;
      return { bytes: PNG, mime: "image/png" };
    },
  });
  const result = await cache.load("https://tracker.example/pixel.gif");
  assert.equal(result, null);
  assert.equal(fetches, 0);
  assert.equal(cache.sizeBytes(), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the LRU drops the oldest file when the size cap is crossed", async () => {
  const dir = tempDir();
  const cache = createImageDiskCache({
    dir,
    maxBytes: PNG.length + 8,
    fetch: async (url) => ({ bytes: Buffer.concat([PNG, Buffer.from(url.slice(-1))]), mime: "image/png" }),
  });
  await cache.load("https://cdn.example/a.png");
  await cache.load("https://cdn.example/b.png");
  assert.equal(cache.has("https://cdn.example/a.png"), false);
  assert.equal(cache.has("https://cdn.example/b.png"), true);
  assert.ok(cache.sizeBytes() <= PNG.length + 8);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a non-image response is rejected and never stored", async () => {
  const dir = tempDir();
  const cache = createImageDiskCache({
    dir,
    fetch: async () => ({ bytes: Buffer.from("<html>"), mime: "text/html" }),
  });
  assert.equal(await cache.load("https://cdn.example/not-an-image"), null);
  assert.equal(cache.has("https://cdn.example/not-an-image"), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the caps are 8 MiB per image and 2048 entries", () => {
  assert.equal(IMAGE_CACHE_MAX_FILE_BYTES, 8 * 1024 * 1024);
  assert.equal(IMAGE_CACHE_MAX_ENTRIES, 2048);
});

test("concurrent loads of one URL share a single fetch", async () => {
  const dir = tempDir();
  let fetches = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const cache = createImageDiskCache({
    dir,
    fetch: async () => {
      fetches += 1;
      await gate;
      return { bytes: PNG, mime: "image/png" };
    },
  });
  const url = "https://cdn.example/shared.png";
  const loads = [cache.load(url), cache.load(url), cache.load(url)];
  release();
  const results = await Promise.all(loads);
  assert.equal(fetches, 1);
  assert.ok(results.every((r) => r?.file === results[0]?.file));
  // A later load is a plain cache hit, still no new fetch.
  await cache.load(url);
  assert.equal(fetches, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a failed fetch clears the in-flight entry so a retry can run", async () => {
  const dir = tempDir();
  let fetches = 0;
  const cache = createImageDiskCache({
    dir,
    fetch: async () => {
      fetches += 1;
      if (fetches === 1) throw new Error("network down");
      return { bytes: PNG, mime: "image/png" };
    },
  });
  const url = "https://cdn.example/flaky.png";
  await assert.rejects(cache.load(url), /network down/);
  assert.equal((await cache.load(url))?.mime, "image/png");
  assert.equal(fetches, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the entry cap evicts the least recently used image", async () => {
  const dir = tempDir();
  const cache = createImageDiskCache({
    dir,
    maxEntries: 2,
    fetch: async () => ({ bytes: PNG, mime: "image/png" }),
  });
  await cache.load("https://cdn.example/a.png");
  await cache.load("https://cdn.example/b.png");
  await cache.load("https://cdn.example/a.png"); // touch a: b is now oldest
  await cache.load("https://cdn.example/c.png");
  assert.equal(cache.has("https://cdn.example/a.png"), true);
  assert.equal(cache.has("https://cdn.example/b.png"), false);
  assert.equal(cache.has("https://cdn.example/c.png"), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("readCappedBytes stops and cancels a stream that crosses the cap", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(6));
      controller.enqueue(new Uint8Array(6));
      // Never closes: only the cap can end this read.
    },
    cancel() {
      cancelled = true;
    },
  });
  const bytes = await readCappedBytes(new Response(body), 8);
  assert.equal(bytes, null);
  assert.equal(cancelled, true);
});

test("readCappedBytes rejects an over-cap Content-Length without reading", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(4));
    },
    cancel() {
      cancelled = true;
    },
  });
  const response = new Response(body, { headers: { "content-length": String(IMAGE_CACHE_MAX_FILE_BYTES + 1) } });
  assert.equal(await readCappedBytes(response, IMAGE_CACHE_MAX_FILE_BYTES), null);
  assert.equal(cancelled, true);
});

test("readCappedBytes returns a body that fits, byte for byte", async () => {
  const response = new Response(PNG, { headers: { "content-length": String(PNG.length) } });
  const bytes = await readCappedBytes(response, IMAGE_CACHE_MAX_FILE_BYTES);
  assert.deepEqual(bytes, PNG);
});

test("truncated files and expired entries refetch; orphans are pruned", async () => {
  const dir = tempDir();
  let fetches = 0;
  let clock = 1_000_000;
  const cache = createImageDiskCache({
    dir,
    ttlMs: 60_000,
    now: () => clock,
    fetch: async () => {
      fetches += 1;
      return { bytes: PNG, mime: "image/png" };
    },
  });
  const url = "https://cdn.example/a.png";
  const first = await cache.load(url);
  assert.equal(fetches, 1);
  // Truncate the cached file: exists-only serving would keep the stub.
  fs.writeFileSync(first!.file, PNG.subarray(0, 4));
  const second = await cache.load(url);
  assert.equal(fetches, 2, "size mismatch refetches");
  assert.equal(fs.statSync(second!.file).size, PNG.length);
  // Past the TTL the entry is stale (signed URLs expire).
  clock += 61_000;
  await cache.load(url);
  assert.equal(fetches, 3);
  // An orphan file with our naming pattern is pruned on first use of a
  // fresh cache instance (corrupt-index recovery).
  const orphan = path.join(dir, `${"a".repeat(64)}.png`);
  fs.writeFileSync(orphan, PNG);
  const fresh = createImageDiskCache({ dir, fetch: async () => ({ bytes: PNG, mime: "image/png" }) });
  fresh.peek(url);
  assert.equal(fs.existsSync(orphan), false);
});

test("a corrupt index cannot point eviction outside the cache dir", async () => {
  const dir = tempDir();
  const outside = path.join(dir, "..", `z8l-outside-${process.pid}.txt`);
  fs.writeFileSync(outside, "keep me");
  fs.writeFileSync(
    path.join(dir, "index.json"),
    JSON.stringify({
      entries: {
        deadbeef: { url: "https://x.example/a.png", file: outside, mime: "image/png", bytes: 7, lastUsed: 1 },
      },
    }),
  );
  const cache = createImageDiskCache({ dir, maxBytes: 1, fetch: async () => ({ bytes: PNG, mime: "image/png" }) });
  await cache.load("https://cdn.example/b.png");
  assert.equal(fs.readFileSync(outside, "utf8"), "keep me");
  fs.rmSync(outside, { force: true });
});
