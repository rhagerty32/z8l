import { useEffect, useState } from "react";
import { BoundedCache } from "./boundedCache.ts";
import { playableVideoSrc } from "./videoAttachment.ts";

function bytesFromDataUrl(src: string): Blob | null {
  const comma = src.indexOf(",");
  if (!src.startsWith("data:") || comma < 0) return null;
  const header = src.slice(5, comma);
  const mime = header.split(";")[0] || "application/octet-stream";
  const payload = src.slice(comma + 1);
  if (!/;base64/i.test(header)) return new Blob([decodeURIComponent(payload)], { type: mime });
  const binary = atob(payload.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function videoMediaUrl(src: string, filename: string): { url: string; revoke: boolean } {
  const playable = playableVideoSrc(src, filename);
  if (!playable.startsWith("data:")) return { url: playable, revoke: false };
  const blob = bytesFromDataUrl(playable);
  if (!blob) return { url: playable, revoke: false };
  return { url: URL.createObjectURL(blob), revoke: true };
}

export function drawVideoFrame(video: HTMLVideoElement, width: number): string | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const canvas = document.createElement("canvas");
  const height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  try {
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return null;
  }
}

function waitFor(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error("video"));
    };
    const cleanup = () => {
      video.removeEventListener(event, onOk);
      video.removeEventListener("error", onErr);
    };
    video.addEventListener(event, onOk, { once: true });
    video.addEventListener("error", onErr, { once: true });
  });
}

export async function captureVideoFrame(video: HTMLVideoElement, time: number, width: number): Promise<string | null> {
  if (video.readyState < 1) await waitFor(video, "loadedmetadata");
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  const target = duration > 0 ? Math.min(Math.max(0, time), Math.max(0, duration - 0.05)) : 0;
  if (Math.abs(video.currentTime - target) > 0.04) {
    video.currentTime = target;
    await waitFor(video, "seeked");
  }
  if (video.readyState < 2) await waitFor(video, "loadeddata");
  return drawVideoFrame(video, width);
}

// Poster data URLs, bounded by count and retained chars; this was an unbounded Map.
const posterCache = new BoundedCache<string, string>(64, {
  maxWeight: 8_000_000,
  weight: (poster) => poster.length,
});

export function useVideoPoster(src: string | null, filename: string, enabled: boolean): string | null {
  const [poster, setPoster] = useState<string | null>(() => (src ? posterCache.get(`${filename}:${src.length}`) ?? null : null));
  useEffect(() => {
    if (!src || !enabled) {
      setPoster(null);
      return;
    }
    const key = `${filename}:${src.length}`;
    const cached = posterCache.get(key);
    if (cached) {
      setPoster(cached);
      return;
    }
    let cancelled = false;
    const media = videoMediaUrl(src, filename);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = media.url;
    void captureVideoFrame(video, 0.12, 480)
      .then((frame) => {
        if (cancelled || !frame) return;
        posterCache.set(key, frame);
        setPoster(frame);
      })
      .catch(() => {})
      .finally(() => {
        video.removeAttribute("src");
        video.load();
        if (media.revoke) URL.revokeObjectURL(media.url);
      });
    return () => {
      cancelled = true;
    };
  }, [src, filename, enabled]);
  return poster;
}
