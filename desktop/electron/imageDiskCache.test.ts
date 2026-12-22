import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  IMAGE_CACHE_SCHEME,
  createImageDiskCache,
  imageCacheRequestURL,
  isAllowedImageMime,
  isCacheableImageURL,
  parseImageCacheRequest,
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
