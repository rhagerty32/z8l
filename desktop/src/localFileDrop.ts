import { attachmentDragFromEvent } from "./attachmentDrag.ts";
import type { Attachment } from "./types.ts";

export type ThreadDrop = "attachment" | "file" | "invalid" | "reject";

const BLOCKED_EXTENSIONS = new Set(["exe", "bat"]);
export const GMAIL_ATTACHMENT_LIMIT = 25 * 1024 * 1024;

export function fileExtension(name: string): string {
  const base = name.trim().split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function isBlockedLocalFile(file: { name: string }): boolean {
  return BLOCKED_EXTENSIONS.has(fileExtension(file.name));
}

export type OsDragPreview = {
  count: number;
  bytes: number;
  blocked: boolean;
};

/** What the pointer is carrying. Sizes are filled in when the browser has already handed over the files. */
export function previewOsDrag(data: { files?: ArrayLike<File>; items?: ArrayLike<DropItem> } | null): OsDragPreview {
  if (!data) return { count: 0, bytes: 0, blocked: false };
  const items = data.items ? Array.from(data.items).filter((item) => item.kind === "file") : [];
  let count = 0;
  let bytes = 0;
  let blocked = false;
  if (items.length) {
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.() ?? null;
      if (entry?.isDirectory) {
        blocked = true;
        continue;
      }
      const file = item.getAsFile?.() ?? null;
      const name = file?.name || entry?.name || "";
      if (name && isBlockedLocalFile({ name })) blocked = true;
      if (file || name) {
        count += 1;
        bytes += file?.size ?? 0;
      }
    }
    if (count || blocked) return { count, bytes, blocked };
  }
  const files = data.files ? Array.from(data.files) : [];
  for (const file of files) {
    count += 1;
    bytes += file.size;
    if (isBlockedLocalFile(file)) blocked = true;
  }
  return { count, bytes, blocked };
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

type DropItem = {
  kind: string;
  getAsFile?: () => File | null;
  webkitGetAsEntry?: () => { isDirectory?: boolean; name?: string } | null;
};

/** A Finder, Desktop, or Dock file drag. An attachment leaving this app is not one. */
export function dragOffersOsFiles(data: DataTransfer | null): boolean {
  return classifyThreadDrop(data, "") === "file";
}

/**
 * What a drop on a thread means.
 * `file` is an operating-system file. `attachment` is a message file from another thread.
 * `reject` is that same file dragged back onto its own thread.
 */
export function classifyThreadDrop(data: DataTransfer | null, conversationID: string): ThreadDrop | null {
  if (!data) return null;
  const drag = attachmentDragFromEvent(data);
  if (drag) return drag.message?.conversationID === conversationID ? "reject" : "attachment";
  const types = data.types ? Array.from(data.types) : [];
  if (types.includes("Files")) return "file";
  return null;
}

/** Files in an OS drop. Folders are skipped. */
export function filesFromOsDrop(data: { files?: ArrayLike<File>; items?: ArrayLike<DropItem> }): File[] {
  const items = data.items ? Array.from(data.items).filter((item) => item.kind === "file") : [];
  if (items.length) {
    const files: File[] = [];
    let decided = false;
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.() ?? null;
      if (entry?.isDirectory) {
        decided = true;
        continue;
      }
      const file = item.getAsFile?.() ?? null;
      if (file) {
        decided = true;
        files.push(file);
      }
    }
    if (decided) return files;
  }
  return data.files ? Array.from(data.files) : [];
}

export function readFileAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

/** The same attachment record the paperclip button stores on a draft. */
export async function attachmentsFromLocalFiles(files: readonly File[]): Promise<Attachment[]> {
  const added: Attachment[] = [];
  for (const file of files) {
    try {
      const dataURL = await readFileAsDataURL(file);
      if (!dataURL) continue;
      added.push({
        id: crypto.randomUUID(),
        filename: file.name || "File",
        byteCount: file.size,
        kind: file.type.startsWith("image/") ? "image" : "file",
        ...(file.type ? { mimeType: file.type } : {}),
        dataURL,
      });
    } catch {
      continue;
    }
  }
  return added;
}

let guardInstalled = false;

/** Let the page receive OS file drops, and keep the window from opening the file itself. */
export function installOsFileDragGuard(): void {
  if (guardInstalled || typeof document === "undefined") return;
  guardInstalled = true;
  const guard = (event: DragEvent) => {
    if (!dragOffersOsFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.type !== "drop" && event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };
  document.addEventListener("dragenter", guard, true);
  document.addEventListener("dragover", guard, true);
  document.addEventListener("drop", guard, true);
}
