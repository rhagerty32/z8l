import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const IMAGE_CACHE_SCHEME = "z8l-img";
export const IMAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
/** One image may not exceed this, however it arrives. Enforced while streaming, not after. */
export const IMAGE_CACHE_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Entry cap alongside the byte cap: thousands of tiny tracking pixels must not grow the index forever. */
export const IMAGE_CACHE_MAX_ENTRIES = 2048;

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};

export type CachedImage = {
  file: string;
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
};

type IndexEntry = CachedImage & { lastUsed: number; url: string };

type IndexFile = { entries: Record<string, IndexEntry> };

export function isCacheableImageURL(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function isAllowedImageMime(mime: string): boolean {
  const clean = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  return clean in MIME_EXT;
}

/**
 * Read a response body with a hard byte cap. Returns null as soon as the cap
 * is crossed (or Content-Length already says it will be) and cancels the
 * stream, so an oversized or endless body is never fully downloaded first.
 */
export async function readCappedBytes(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) {
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > maxBytes ? null : bytes;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export function imageCacheKey(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export function imageCacheRequestURL(url: string): string {
  return `${IMAGE_CACHE_SCHEME}://local/?u=${encodeURIComponent(url)}`;
}

export function parseImageCacheRequest(requestURL: string): string | null {
  try {
    const parsed = new URL(requestURL);
    if (parsed.protocol !== `${IMAGE_CACHE_SCHEME}:`) return null;
    const remote = parsed.searchParams.get("u");
    if (!remote || !isCacheableImageURL(remote)) return null;
    return remote;
  } catch {
    return null;
  }
}

function readDims(bytes: Buffer): { width?: number; height?: number } {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  return {};
}

export function createImageDiskCache(options: {
  dir: string;
  maxBytes?: number;
  maxEntries?: number;
  allowRemote?: () => boolean;
  fetch?: (url: string) => Promise<{ bytes: Buffer; mime: string; width?: number; height?: number } | null>;
}) {
  const maxBytes = options.maxBytes ?? IMAGE_CACHE_MAX_BYTES;
  const maxEntries = options.maxEntries ?? IMAGE_CACHE_MAX_ENTRIES;
  /** Concurrent loads of one URL share a single fetch. */
  const inFlight = new Map<string, Promise<CachedImage | null>>();
  let pruned = false;
  let lastStamp = 0;
  /** Monotonic last-used stamp: same-millisecond hits still order correctly for LRU. */
  const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));
  const indexPath = path.join(options.dir, "index.json");
  let index: IndexFile | null = null;

  const ensure = () => {
    fs.mkdirSync(options.dir, { recursive: true });
  };

  const loadIndex = (): IndexFile => {
    if (index) return index;
    try {
      index = JSON.parse(fs.readFileSync(indexPath, "utf8")) as IndexFile;
      if (!index.entries) index = { entries: {} };
    } catch {
      index = { entries: {} };
    }
    return index;
  };

  const saveIndex = () => {
    ensure();
    fs.writeFileSync(indexPath, JSON.stringify(loadIndex()), { mode: 0o600 });
  };

  const sizeBytes = () => Object.values(loadIndex().entries).reduce((sum, entry) => sum + entry.bytes, 0);

  const evict = () => {
    const entries = loadIndex().entries;
    const ordered = Object.values(entries).sort((a, b) => a.lastUsed - b.lastUsed);
    let removed = false;
    while ((sizeBytes() > maxBytes || Object.keys(entries).length > maxEntries) && ordered.length > 0) {
      const oldest = ordered.shift();
      if (!oldest) break;
      try {
        fs.rmSync(oldest.file, { force: true });
      } catch {
        /* already gone */
      }
      delete entries[imageCacheKey(oldest.url)];
      removed = true;
    }
    if (removed) saveIndex();
  };

  /** A cache written by an older build may already exceed the caps; shrink it on first use. */
  const pruneOnce = () => {
    if (pruned) return;
    pruned = true;
    evict();
  };

  const remember = (url: string, bytes: Buffer, mime: string, width?: number, height?: number): CachedImage | null => {
    if (!isAllowedImageMime(mime) || bytes.length === 0 || bytes.length > IMAGE_CACHE_MAX_FILE_BYTES) return null;
    ensure();
    const key = imageCacheKey(url);
    const ext = MIME_EXT[mime.split(";")[0]!.trim().toLowerCase()] ?? "img";
    const file = path.join(options.dir, `${key}.${ext}`);
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    const dims = width && height ? { width, height } : readDims(bytes);
    const entry: IndexEntry = {
      url,
      file,
      mime: mime.split(";")[0]!.trim().toLowerCase(),
      bytes: bytes.length,
      width: dims.width,
      height: dims.height,
      lastUsed: stamp(),
    };
    loadIndex().entries[key] = entry;
    evict();
    saveIndex();
    // Eviction may have dropped the entry just written (a single file over the byte cap).
    return loadIndex().entries[key] ?? null;
  };

  const hit = (url: string): CachedImage | null => {
    const entry = loadIndex().entries[imageCacheKey(url)];
    if (!entry || !fs.existsSync(entry.file)) return null;
    entry.lastUsed = stamp();
    saveIndex();
    return entry;
  };

  return {
    has(url: string): boolean {
      const entry = loadIndex().entries[imageCacheKey(url)];
      return Boolean(entry && fs.existsSync(entry.file));
    },
    sizeBytes,
    peek(url: string): CachedImage | null {
      pruneOnce();
      return hit(url);
    },
    load(url: string): Promise<CachedImage | null> {
      if (!isCacheableImageURL(url)) return Promise.resolve(null);
      pruneOnce();
      const cached = hit(url);
      if (cached) return Promise.resolve(cached);
      const key = imageCacheKey(url);
      const pending = inFlight.get(key);
      if (pending) return pending;
      if (options.allowRemote && !options.allowRemote()) return Promise.resolve(null);
      if (!options.fetch) return Promise.resolve(null);
      const fetchImage = options.fetch;
      let loadPromise!: Promise<CachedImage | null>;
      loadPromise = (async () => {
        const fetched = await fetchImage(url);
        if (!fetched) return null;
        return remember(url, fetched.bytes, fetched.mime, fetched.width, fetched.height);
      })().finally(() => {
        if (inFlight.get(key) === loadPromise) inFlight.delete(key);
      });
      inFlight.set(key, loadPromise);
      return loadPromise;
    },
  };
}
