import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { mimeFromFilename } from "./clipboardFiles.js";

/** A little above Gmail's 25 MB cap, so the draft can still show the "too large" warning. */
export const DROPPED_FILE_MAX_BYTES = 35 * 1024 * 1024;

export type DroppedFileResult =
  | { ok: true; name: string; mimeType: string; byteCount: number; dataURL: string }
  | { ok: false; reason: "missing" | "folder" | "too-large" };

/** Bytes for a Finder file. The path comes from the preload, not from renderer text. */
export async function readDroppedFile(filePath: unknown): Promise<DroppedFileResult> {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return { ok: false, reason: "missing" };
  const resolved = path.resolve(filePath);
  try {
    const info = await stat(resolved);
    if (info.isDirectory()) return { ok: false, reason: "folder" };
    if (!info.isFile()) return { ok: false, reason: "missing" };
    if (info.size > DROPPED_FILE_MAX_BYTES) return { ok: false, reason: "too-large" };
    const bytes = await readFile(resolved);
    const name = path.basename(resolved) || "File";
    const mimeType = mimeFromFilename(name);
    return { ok: true, name, mimeType, byteCount: info.size, dataURL: `data:${mimeType};base64,${bytes.toString("base64")}` };
  } catch {
    return { ok: false, reason: "missing" };
  }
}
