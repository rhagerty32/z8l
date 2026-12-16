import path from "node:path";

/** Attachment saves are data or blob URLs. Other downloads (updates) keep their own flow. */
export function isSilentDownloadURL(url: string): boolean {
  const head = url.slice(0, 24).toLowerCase();
  return head.startsWith("data:") || head.startsWith("blob:") || head.startsWith("z8l-blob:");
}

/** The name on the attachment, with path pieces and control characters removed. */
export function safeDownloadName(filename: string): string {
  const base = path.basename(filename.replace(/\\/g, "/")).replace(/[\u0000-\u001f]/g, "").trim();
  const cleaned = base.replace(/^\.+/, "");
  return (cleaned || "download").slice(0, 180);
}

/** A chosen folder when it still exists, otherwise the system Downloads folder. */
export function resolveDownloadDir(
  custom: string | null | undefined,
  downloads: string,
  isDir: (candidate: string) => boolean,
): string {
  const trimmed = custom?.trim() ?? "";
  if (trimmed && path.isAbsolute(trimmed) && isDir(trimmed)) return trimmed;
  return downloads;
}

/** True when `target` is a file inside `root`, not the folder itself and not outside it. */
export function downloadPathAllowed(root: string, target: string): boolean {
  const base = path.resolve(root);
  const file = path.resolve(target);
  const rel = path.relative(base, file);
  if (!rel || rel === ".") return false;
  if (rel.startsWith(`..${path.sep}`) || rel === ".." || path.isAbsolute(rel)) return false;
  return true;
}

/** `report.pdf`, then `report (1).pdf`, when that name is already in the folder. */
export function uniqueSavePath(dir: string, filename: string, exists: (candidate: string) => boolean): string {
  const safe = safeDownloadName(filename);
  const ext = path.extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  let candidate = path.join(dir, safe);
  for (let n = 1; exists(candidate) && n < 1000; n += 1) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
  }
  return candidate;
}
