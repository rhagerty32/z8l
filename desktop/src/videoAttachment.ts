import type { Attachment } from "./types.ts";
import { formatAudioTime } from "./audioAttachment.ts";

/**
 * Video attachments play inline with a custom HUD. Detection matches audio:
 * MIME first, then the filename, so a Gmail octet-stream MP4 still plays.
 */

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv)$/i;
const VIDEO_MIME = new Set([
  "video/mp4",
  "video/x-m4v",
  "video/webm",
  "video/quicktime",
  "video/ogg",
]);

export function isVideoAttachment(file: Pick<Attachment, "filename" | "mimeType">): boolean {
  const mime = (file.mimeType ?? "").split(";")[0].trim().toLowerCase();
  if (VIDEO_MIME.has(mime)) return true;
  return VIDEO_EXT.test(file.filename);
}

const VIDEO_MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
};

/**
 * A data URL a media element will play. Fetched videos can arrive as
 * application/octet-stream, and Chromium refuses those in a video element.
 */
export function playableVideoSrc(src: string, filename: string): string {
  if (!src.startsWith("data:")) return src;
  const comma = src.indexOf(",");
  if (comma < 0) return src;
  const header = src.slice(5, comma);
  const mime = header.split(";")[0].trim().toLowerCase();
  if (VIDEO_MIME.has(mime)) return src;
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const named = VIDEO_MIME_BY_EXT[ext];
  if (!named) return src;
  const params = header.includes(";") ? header.slice(header.indexOf(";")) : "";
  return `data:${named}${params}${src.slice(comma)}`;
}

export const formatVideoTime = formatAudioTime;

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function formatPlaybackRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "1×";
  const rounded = Number(rate.toFixed(2));
  return `${rounded}×`;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function fractionAtTime(duration: number, time: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return clamp01(time / duration);
}

export function timeAtFraction(duration: number, fraction: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return clamp01(fraction) * duration;
}

/** Keep the hover preview inside the timeline, even at the first and last frames. */
export function scrubPreviewLeft(fraction: number, trackWidth: number, previewWidth: number): number {
  if (trackWidth <= 0 || previewWidth <= 0) return 0;
  const center = clamp01(fraction) * trackWidth;
  const half = previewWidth / 2;
  return Math.min(trackWidth - half, Math.max(half, center));
}

/** Bucket hover times so nearby seeks reuse one captured frame. */
export function scrubFrameKey(time: number, step = 0.2): number {
  if (!Number.isFinite(time) || time < 0) return 0;
  const size = step > 0 ? step : 0.2;
  return Number((Math.round(time / size) * size).toFixed(5));
}

export function bufferedFraction(buffered: TimeRanges | null, duration: number): number {
  if (!buffered || !Number.isFinite(duration) || duration <= 0 || buffered.length === 0) return 0;
  try {
    return clamp01(buffered.end(buffered.length - 1) / duration);
  } catch {
    return 0;
  }
}
