import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 20_000_000;

/** Lowercase extension used to pick the system file icon. */
export function fileDragExtension(filename: string): string {
  const base = filename.trim().split(/[/\\]/).pop() ?? "";
  const ext = path.extname(base).replace(/^\./, "").toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : "";
}

/** Keep the attachment's own name, without a path or control characters. */
export function attachmentDownloadName(filename: string): string {
  const base = filename.trim().split(/[/\\]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, "").replace(/^\.+/, "").trim();
  return cleaned.slice(0, 180) || "attachment";
}

export function decodeAttachmentDataURL(dataURL: string): Buffer | null {
  const match = /^data:[^;,]*;base64,([A-Za-z0-9+/=\s]+)$/.exec(dataURL);
  if (!match) return null;
  const bytes = Buffer.from(match[1].replace(/\s/g, ""), "base64");
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
  return bytes;
}

function safeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return cleaned || "file";
}

/**
 * Attachment bytes for a drag live under the OS temp directory, using the real filename
 * so the app that receives the drop sees "Brief.pdf". Nothing is written to Downloads.
 */
export class AttachmentFileDragStore {
  private staged = new Map<string, string>();

  constructor(private readonly tempRoot: string) {}

  has(id: string): boolean {
    const tempPath = this.staged.get(id);
    return Boolean(tempPath && fs.existsSync(tempPath));
  }

  stage(id: string, filename: string, bytes: Buffer): boolean {
    if (!id || bytes.length === 0 || bytes.length > MAX_BYTES) return false;
    const prev = this.staged.get(id);
    if (prev && fs.existsSync(prev)) return true;
    const name = attachmentDownloadName(filename);
    const dir = path.join(this.tempRoot, safeId(id));
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, name);
    const partial = `${tempPath}.partial`;
    fs.writeFileSync(partial, bytes);
    fs.renameSync(partial, tempPath);
    this.staged.set(id, tempPath);
    return true;
  }

  /** Temp path handed to the native drag. The receiver copies the bytes from here. */
  path(id: string): string | null {
    const tempPath = this.staged.get(id);
    if (!tempPath || !fs.existsSync(tempPath)) return null;
    return tempPath;
  }

  discard(id: string): void {
    const tempPath = this.staged.get(id);
    this.staged.delete(id);
    if (!tempPath) return;
    fs.rmSync(path.dirname(tempPath), { recursive: true, force: true });
  }

  clear(): void {
    this.staged.clear();
    fs.rmSync(this.tempRoot, { recursive: true, force: true });
  }
}
