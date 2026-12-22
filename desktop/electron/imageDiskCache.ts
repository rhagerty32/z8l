import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const IMAGE_CACHE_SCHEME = "z8l-img";
export const IMAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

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
  allowRemote?: () => boolean;
  fetch?: (url: string) => Promise<{ bytes: Buffer; mime: string; width?: number; height?: number } | null>;
}) {
  const maxBytes = options.maxBytes ?? IMAGE_CACHE_MAX_BYTES;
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
    while (sizeBytes() > maxBytes && ordered.length > 0) {
      const oldest = ordered.shift();
      if (!oldest) break;
      try {
        fs.rmSync(oldest.file, { force: true });
      } catch {
        /* already gone */
      }
      delete entries[imageCacheKey(oldest.url)];
    }
    saveIndex();
  };

  const remember = (url: string, bytes: Buffer, mime: string, width?: number, height?: number): CachedImage | null => {
    if (!isAllowedImageMime(mime) || bytes.length === 0 || bytes.length > MAX_FILE_BYTES) return null;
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
      lastUsed: Date.now(),
    };
    loadIndex().entries[key] = entry;
    evict();
    return entry;
  };

  const hit = (url: string): CachedImage | null => {
    const entry = loadIndex().entries[imageCacheKey(url)];
    if (!entry || !fs.existsSync(entry.file)) return null;
    entry.lastUsed = Date.now();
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
      return hit(url);
    },
    async load(url: string): Promise<CachedImage | null> {
      if (!isCacheableImageURL(url)) return null;
      const cached = hit(url);
      if (cached) return cached;
      if (options.allowRemote && !options.allowRemote()) return null;
      if (!options.fetch) return null;
      const fetched = await options.fetch(url);
      if (!fetched) return null;
      return remember(url, fetched.bytes, fetched.mime, fetched.width, fetched.height);
    },
  };
}
