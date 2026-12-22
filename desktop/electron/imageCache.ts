import path from "node:path";
import { timedFetch } from "./fetchTimeout.js";
import { userDataDir } from "./paths.js";
import { createImageDiskCache, isAllowedImageMime, type CachedImage } from "./imageDiskCache.js";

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
      fetch: async (url) => {
        const response = await timedFetch(url, {
          headers: { "User-Agent": "z8l/0.1", Accept: "image/*" },
          redirect: "follow",
        });
        if (!response.ok) return null;
        const mime = response.headers.get("content-type") ?? "";
        if (!isAllowedImageMime(mime)) return null;
        const bytes = Buffer.from(await response.arrayBuffer());
        return { bytes, mime };
      },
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
