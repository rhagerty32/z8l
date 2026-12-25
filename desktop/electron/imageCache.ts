import path from "node:path";
import { DEFAULT_FETCH_TIMEOUT_MS, fetchAndConsumeWithTimeout } from "./fetchTimeout.js";
import { userDataDir } from "./paths.js";
import {
  createImageDiskCache,
  IMAGE_CACHE_MAX_FILE_BYTES,
  isAllowedImageMime,
  readCappedBytes,
  type CachedImage,
} from "./imageDiskCache.js";

let remoteAllowed = true;
let cache: ReturnType<typeof createImageDiskCache> | null = null;

export function setRemoteImageFetchAllowed(on: boolean): void {
  remoteAllowed = on;
}

export function remoteImageFetchAllowed(): boolean {
  return remoteAllowed;
}

function disk() {
  if (!cache) {
    cache = createImageDiskCache({
      dir: path.join(userDataDir(), "cache", "images"),
      allowRemote: () => remoteAllowed,
      fetch: async (url) =>
        // Body read inside the deadline and capped while streaming: an
        // oversized or stalled image is cut off, never fully downloaded.
        fetchAndConsumeWithTimeout(
          (input, init) => fetch(input, init),
          url,
          { headers: { "User-Agent": "z8l/0.1", Accept: "image/*" }, redirect: "follow" },
          DEFAULT_FETCH_TIMEOUT_MS,
          "Image",
          async (response) => {
            const mime = response.headers.get("content-type") ?? "";
            if (!response.ok || !isAllowedImageMime(mime)) {
              await response.body?.cancel().catch(() => undefined);
              return null;
            }
            const bytes = await readCappedBytes(response, IMAGE_CACHE_MAX_FILE_BYTES);
            return bytes ? { bytes, mime } : null;
          },
        ),
    });
  }
  return cache;
}

export const imageDiskCache = {
  load(url: string): Promise<CachedImage | null> {
    return disk().load(url);
  },
  peek(url: string): CachedImage | null {
    return disk().peek(url);
  },
};
