import { isSheetAttachment } from "./sheet/detect.ts";
import type { Attachment } from "./types.ts";
import { isVideoAttachment } from "./videoAttachment.ts";

/** Remote files larger than this keep a type label. Matches the attachment fetch ceiling. */
export const THUMB_MAX_BYTES = 20_000_000;

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;

export type ThumbKind = "image" | "pdf" | "sheet" | "video";

/**
 * What a thumbnail can draw. Extension wins over a missing or generic MIME type, so a PNG Gmail
 * stored as application/octet-stream and an .xlsx (a zip) still preview.
 */
export function thumbKind(file: Pick<Attachment, "filename" | "kind" | "mimeType">): ThumbKind | null {
  const name = file.filename.toLowerCase();
  const mime = (file.mimeType ?? "").split(";")[0].trim().toLowerCase();
  const raster = mime.startsWith("image/") && mime !== "image/svg+xml";
  if (file.kind === "image" || raster || IMAGE_EXT.test(name)) {
    if (mime === "image/svg+xml" || name.endsWith(".svg") || name.endsWith(".heic") || mime === "image/heic") return null;
    return "image";
  }
  if (name.endsWith(".pdf") || mime === "application/pdf") return "pdf";
  if (isSheetAttachment(file.filename, file.mimeType)) return "sheet";
  if (isVideoAttachment(file)) return "video";
  return null;
}

/** True when a thumbnail should download bytes that are not already on the attachment. */
export function wantsThumbDownload(file: Pick<Attachment, "filename" | "kind" | "mimeType" | "byteCount">): boolean {
  if (thumbKind(file) === null) return false;
  return !(file.byteCount > THUMB_MAX_BYTES);
}
