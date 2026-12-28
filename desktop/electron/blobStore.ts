import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { MailCache, Message } from "./types.js";

/** Custom protocol that serves inline images from the blob directory. */
export const BLOB_SCHEME = "z8l-blob";

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};
const MIME_BY_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
const FILE_NAME = /^[a-f0-9]{64}\.(png|jpg|gif|webp|bmp)$/;
const DATA_IMAGE = /data:(image\/(?:png|jpe?g|gif|webp|bmp));base64,([A-Za-z0-9+/=]+)/gi;
/** Below this many base64 characters an inline image stays inline (spacers, bullets). */
const MIN_MIGRATE_CHARS = 1500;
const BLOB_URL = new RegExp(`${BLOB_SCHEME}://local/([a-f0-9]{64}\\.(?:png|jpg|gif|webp|bmp))`, "g");

export function blobURL(fileName: string): string {
  return `${BLOB_SCHEME}://local/${fileName}`;
}

export function mimeForBlobName(fileName: string): string {
  return MIME_BY_EXT[fileName.split(".").pop() ?? ""] ?? "application/octet-stream";
}

export type MigrationResult = { messages: number; images: number; failed: number };

/**
 * Content-addressed store for inline images. Each image is written once under its
 * SHA-256, so the bubble HTML, the raw HTML and any other message that carries the
 * same picture all point at one file instead of repeating the base64.
 */
export function createBlobStore(dirProvider: () => string) {
  const known = new Set<string>();
  let ensured: string | null = null;

  function dir(): string {
    const d = dirProvider();
    if (ensured !== d) {
      fs.mkdirSync(d, { recursive: true });
      ensured = d;
      known.clear();
    }
    return d;
  }

  function putFile(bytes: Buffer, ext: string): string | null {
    try {
      const name = `${createHash("sha256").update(bytes).digest("hex")}.${ext}`;
      const base = dir();
      const file = path.join(base, name);
      if (known.has(name) && fs.existsSync(file)) return name;
      known.delete(name);
      if (!fs.existsSync(file)) {
        const tmp = `${file}.tmp-${process.pid}`;
        const fd = fs.openSync(tmp, "w", 0o600);
        try {
          fs.writeSync(fd, bytes);
          // fsync before rename: without it a power loss can leave a
          // zero/truncated blob that full-marked messages point at and
          // nothing ever refetches.
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(tmp, file);
        try {
          const dirFd = fs.openSync(base, "r");
          try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
        } catch { /* directory fsync is best-effort */ }
      }
      known.add(name);
      return name;
    } catch {
      return null;
    }
  }

  function migrateHtml(html: string | undefined, counters: MigrationResult): string | undefined {
    if (!html || !/data:image\//i.test(html)) return html;
    return html.replace(DATA_IMAGE, (match, mime: string, b64: string) => {
      if (b64.length < MIN_MIGRATE_CHARS) return match;
      const ext = EXT_BY_MIME[mime.toLowerCase()];
      if (!ext) return match;
      const name = putFile(Buffer.from(b64, "base64"), ext);
      if (!name) {
        counters.failed += 1;
        return match;
      }
      counters.images += 1;
      return blobURL(name);
    });
  }

  return {
    /** Store image bytes and return the URL that stands in for them in HTML. */
    put(bytes: Buffer, mime: string): string | null {
      const ext = EXT_BY_MIME[mime.toLowerCase()];
      if (!ext || bytes.length === 0) return null;
      const name = putFile(bytes, ext);
      return name ? blobURL(name) : null;
    },

    /** Absolute path for a protocol request, or null when it is not a stored blob. */
    fileForRequest(requestURL: string): { file: string; mime: string } | null {
      let parsed: URL;
      try {
        parsed = new URL(requestURL);
      } catch {
        return null;
      }
      if (parsed.protocol !== `${BLOB_SCHEME}:`) return null;
      const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      if (!FILE_NAME.test(name)) return null;
      const file = path.join(dir(), name);
      if (!fs.existsSync(file)) return null;
      return { file, mime: mimeForBlobName(name) };
    },

    has(fileName: string): boolean {
      return FILE_NAME.test(fileName) && fs.existsSync(path.join(dir(), fileName));
    },

    /**
     * Move base64 images that old caches carry inside `htmlBody` and `rawHtmlBody`
     * into the store. Mutates the cache in place and only swaps a message's HTML
     * after its blobs are on disk; an image that cannot be written stays inline.
     */
    migrateCache(cache: Pick<MailCache, "messages">): MigrationResult {
      const counters: MigrationResult = { messages: 0, images: 0, failed: 0 };
      for (const list of Object.values(cache.messages)) {
        for (let i = 0; i < list.length; i++) {
          const message = list[i]!;
          if (!message.htmlBody && !message.rawHtmlBody) continue;
          const before = counters.images;
          const htmlBody = migrateHtml(message.htmlBody, counters);
          const rawHtmlBody = migrateHtml(message.rawHtmlBody, counters);
          if (counters.images === before) continue;
          const next: Message = { ...message };
          if (htmlBody !== undefined) next.htmlBody = htmlBody;
          if (rawHtmlBody !== undefined) next.rawHtmlBody = rawHtmlBody;
          list[i] = next;
          counters.messages += 1;
        }
      }
      return counters;
    },

    /** True when every blob a cache refers to is present on disk. */
    allReferencedBlobsExist(cache: Pick<MailCache, "messages">): boolean {
      const base = dir();
      const seen = new Set<string>();
      for (const list of Object.values(cache.messages)) {
        for (const message of list) {
          for (const html of [message.htmlBody, message.rawHtmlBody]) {
            if (!html || !html.includes(`${BLOB_SCHEME}://`)) continue;
            for (const match of html.matchAll(BLOB_URL)) {
              const name = match[1]!;
              if (seen.has(name)) continue;
              if (!fs.existsSync(path.join(base, name))) return false;
              seen.add(name);
            }
          }
        }
      }
      return true;
    },

    /** Total bytes on disk (for reports). */
    sizeOnDisk(): number {
      try {
        return fs.readdirSync(dir()).reduce((sum, f) => sum + fs.statSync(path.join(dir(), f)).size, 0);
      } catch {
        return 0;
      }
    },
  };
}

export type BlobStore = ReturnType<typeof createBlobStore>;
