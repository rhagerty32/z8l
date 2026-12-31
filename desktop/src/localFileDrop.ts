import { attachmentDragFromEvent } from "./attachmentDrag.ts";
import { desktopAPI } from "./desktopApi.ts";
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
  /** Largest file already listed. Zero while Finder has not handed over sizes. */
  maxBytes: number;
};

/**
 * What the pointer is carrying.
 * File items are counted and not opened. Opening them during the drag clears the drop on macOS.
 */
export function previewOsDrag(data: { files?: ArrayLike<File>; items?: ArrayLike<DropItem> } | null): OsDragPreview {
  if (!data) return { count: 0, bytes: 0, blocked: false, maxBytes: 0 };
  const items = data.items ? Array.from(data.items).filter((item) => item.kind === "file") : [];
  const files = data.files ? Array.from(data.files) : [];
  let bytes = 0;
  let maxBytes = 0;
  let blocked = false;
  for (const file of files) {
    bytes += file.size;
    if (file.size > maxBytes) maxBytes = file.size;
    if (isBlockedLocalFile(file)) blocked = true;
  }
  if (items.length) return { count: items.length, bytes, blocked: false, maxBytes };
  return { count: files.length, bytes, blocked, maxBytes };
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

/**
 * A Finder drag the window should accept.
 * macOS often hides the type list until the drop, so an empty list still counts.
 * A message attachment leaving this app does not.
 */
export function shouldClaimOsFileDrag(data: DataTransfer | null): boolean {
  if (!data || attachmentDragFromEvent(data)) return false;
  const types = data.types ? Array.from(data.types) : [];
  if (types.includes("Files")) return true;
  return types.length === 0;
}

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
  // Esc cancelled this OS drag: it attaches nothing, even if the pointer
  // is still over the window and a drop event still fires.
  if (osDragCancelled) return null;
  const types = data.types ? Array.from(data.types) : [];
  if (types.includes("Files") || types.length === 0) return "file";
  return null;
}

export type OsDropRead = {
  files: File[];
  refusal: "folder" | "program" | null;
};

function itemEntry(item: DropItem): { isDirectory?: boolean; name?: string } | null {
  try {
    return item.webkitGetAsEntry?.() ?? null;
  } catch {
    return null;
  }
}

/** Files in an OS drop. Folders and programs are left out. The file list is copied before any item is opened. */
export function readOsDrop(data: { files?: ArrayLike<File>; items?: ArrayLike<DropItem> }): OsDropRead {
  const listed = data.files ? Array.from(data.files) : [];
  const items = data.items ? Array.from(data.items).filter((item) => item.kind === "file") : [];
  const directories = new Set<string>();
  let files: File[] = [];
  if (listed.length) {
    for (const item of items) {
      const entry = itemEntry(item);
      if (entry?.isDirectory) directories.add(entry.name ?? "");
    }
    files = listed.filter((file) => !directories.has(file.name));
  } else {
    for (const item of items) {
      const entry = itemEntry(item);
      if (entry?.isDirectory) {
        directories.add(entry.name ?? "");
        continue;
      }
      const file = item.getAsFile?.() ?? null;
      if (file) files.push(file);
    }
  }
  const programs = files.filter((file) => isBlockedLocalFile(file));
  files = files.filter((file) => !isBlockedLocalFile(file));
  let refusal: OsDropRead["refusal"] = null;
  if (!files.length && directories.size) refusal = "folder";
  else if (!files.length && programs.length) refusal = "program";
  return { files, refusal };
}

/** Files in an OS drop. Folders are skipped. */
export function filesFromOsDrop(data: { files?: ArrayLike<File>; items?: ArrayLike<DropItem> }): File[] {
  return readOsDrop(data).files;
}

export function readFileAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

type LocalBytes =
  | { dataURL: string; filename: string; mimeType: string; byteCount: number }
  | "too-large"
  | "skip";

async function bytesForLocalFile(file: File): Promise<LocalBytes> {
  const read = typeof window === "undefined" ? null : desktopAPI()?.readDroppedFile;
  if (read) {
    try {
      const result = await read(file);
      if (result?.ok) {
        return {
          dataURL: result.dataURL,
          filename: result.name || file.name || "File",
          mimeType: result.mimeType || file.type,
          byteCount: result.byteCount || file.size,
        };
      }
      if (result && !result.ok && result.reason === "too-large") return "too-large";
      if (result && !result.ok && result.reason === "folder") return "skip";
    } catch {
      /* the blob below is the fallback */
    }
  }
  try {
    const dataURL = await readFileAsDataURL(file);
    if (!dataURL) return "skip";
    return {
      dataURL,
      filename: file.name || "File",
      mimeType: file.type,
      byteCount: file.size,
    };
  } catch {
    return "skip";
  }
}

export type LocalAttachResult = {
  added: Attachment[];
  tooLarge: boolean;
};

/** The same attachment record the paperclip button stores on a draft. */
export async function attachmentsFromLocalFiles(files: readonly File[]): Promise<LocalAttachResult> {
  const added: Attachment[] = [];
  let tooLarge = false;
  for (const file of files) {
    const bytes = await bytesForLocalFile(file);
    if (bytes === "too-large") {
      tooLarge = true;
      continue;
    }
    if (bytes === "skip") continue;
    const mimeType = bytes.mimeType || file.type;
    added.push({
      id: crypto.randomUUID(),
      filename: bytes.filename || "File",
      byteCount: bytes.byteCount,
      kind: mimeType.startsWith("image/") ? "image" : "file",
      ...(mimeType ? { mimeType } : {}),
      dataURL: bytes.dataURL,
    });
  }
  return { added, tooLarge };
}

let guardInstalled = false;

export type OsFileDragState = {
  active: boolean;
  /** Pointer is over the thread/compose pane, which shows its own overlay. */
  overThread: boolean;
  /** Pointer is over a thread row/pin, which highlights itself. */
  overRow: boolean;
  /** Pointer is anywhere over the thread list, including gaps/header. */
  overList: boolean;
  /** Pointer is over the main left sidebar. */
  overSidebar: boolean;
  /** Sender/title of the row under the pointer, for "Attach to <sender>". */
  rowSender: string;
  /** Conversation id of the row under the pointer. */
  rowId: string;
  /** Subject of the row under the pointer. */
  rowSubject: string;
  preview: OsDragPreview;
};

const idleDrag: OsFileDragState = {
  active: false,
  overThread: false,
  overRow: false,
  overList: false,
  overSidebar: false,
  rowSender: "",
  rowId: "",
  rowSubject: "",
  preview: { count: 0, bytes: 0, blocked: false, maxBytes: 0 },
};
let dragState: OsFileDragState = idleDrag;
let dragHeartbeat: number | undefined;
const dragListeners = new Set<() => void>();

export function osFileDragState(): OsFileDragState {
  return dragState;
}

export function subscribeOsFileDrag(listener: () => void): () => void {
  dragListeners.add(listener);
  return () => dragListeners.delete(listener);
}

function setDragState(next: OsFileDragState) {
  if (
    dragState.active === next.active &&
    dragState.overThread === next.overThread &&
    dragState.overRow === next.overRow &&
    dragState.overList === next.overList &&
    dragState.overSidebar === next.overSidebar &&
    dragState.rowSender === next.rowSender &&
    dragState.rowId === next.rowId &&
    dragState.rowSubject === next.rowSubject &&
    dragState.preview.count === next.preview.count &&
    dragState.preview.bytes === next.preview.bytes
  ) {
    return;
  }
  dragState = next;
  for (const listener of dragListeners) listener();
}

function endOsFileDrag() {
  if (typeof window !== "undefined") window.clearTimeout(dragHeartbeat);
  dragHeartbeat = undefined;
  if (typeof document !== "undefined") delete document.documentElement.dataset.osFileDrag;
  setDragState(idleDrag);
}

/** Where the pointer is, for choosing which drop feedback to show. */
export function osDragTarget(target: EventTarget | null): {
  overThread: boolean;
  overRow: boolean;
  overList: boolean;
  overSidebar: boolean;
  rowSender: string;
  rowId: string;
  rowSubject: string;
} {
  const el = typeof Element !== "undefined" && target instanceof Element ? target : null;
  if (!el) return { overThread: false, overRow: false, overList: false, overSidebar: false, rowSender: "", rowId: "", rowSubject: "" };
  const row = el.closest<HTMLElement>("[data-conversation-id]");
  const text = (selector: string) => row?.querySelector(selector)?.textContent?.trim() ?? "";
  return {
    overThread: Boolean(el.closest(".thread-pane")),
    overRow: Boolean(row),
    overList: Boolean(el.closest(".list-pane")),
    overSidebar: Boolean(el.closest('[data-slot="sidebar-container"], [data-slot="sidebar-inner"], .sidebar')),
    rowSender: row?.dataset.dropSender?.trim() || text(".tl-sender-text") || text(".pin-title"),
    rowId: row?.dataset.conversationId ?? "",
    rowSubject: row?.dataset.dropSubject?.trim() || text(".tl-subject"),
  };
}

const previewCache = new WeakMap<DataTransfer, { at: number; preview: OsDragPreview }>();

function cachedPreview(data: DataTransfer | null): OsDragPreview {
  if (!data) return previewOsDrag(data);
  const now = performance.now();
  const hit = previewCache.get(data);
  if (hit && now - hit.at < 250) return hit.preview;
  const preview = previewOsDrag(data);
  previewCache.set(data, { at: now, preview });
  return preview;
}

/** Fired on window when Esc cancels a live OS file drag, so row/pane drop
 * targets holding local highlight state can clear it at once. */
export const OS_FILE_DRAG_CANCELLED_EVENT = "z8l:os-file-drag-cancelled";

let osDragCancelled = false;
let cancelClearTimer: number | undefined;

/** Esc was pressed during this OS drag: overlay clears and a later drop
 * attaches nothing until a genuinely new drag starts. */
export function isOsFileDragCancelled(): boolean {
  return osDragCancelled;
}

function clearOsDragCancelled() {
  osDragCancelled = false;
  if (typeof window !== "undefined") window.clearTimeout(cancelClearTimer);
  cancelClearTimer = undefined;
}

/** Cancel the live OS file drag (Esc). Returns false when none is live. */
export function cancelOsFileDrag(): boolean {
  if (!dragState.active) return false;
  osDragCancelled = true;
  endOsFileDrag();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OS_FILE_DRAG_CANCELLED_EVENT));
    // If no further dragover arrives, the drag is over; the next drag is new.
    window.clearTimeout(cancelClearTimer);
    cancelClearTimer = window.setTimeout(clearOsDragCancelled, 1200);
  }
  return true;
}

function noteOsFileDrag(event: DragEvent) {
  if (!shouldClaimOsFileDrag(event.dataTransfer)) return;
  if (osDragCancelled) {
    // Still the cancelled drag moving over the window: stay cleared, and
    // only treat a later drag as new once this one goes quiet / ends.
    window.clearTimeout(cancelClearTimer);
    cancelClearTimer = window.setTimeout(clearOsDragCancelled, 1200);
    return;
  }
  document.documentElement.dataset.osFileDrag = "1";
  const { overThread, overRow, overList, overSidebar, rowSender, rowId, rowSubject } = osDragTarget(event.target);
  setDragState({ active: true, overThread, overRow, overList, overSidebar, rowSender, rowId, rowSubject, preview: cachedPreview(event.dataTransfer) });
  window.clearTimeout(dragHeartbeat);
  // dragover repeats while the drag is alive, even parked. Silence means it ended outside.
  dragHeartbeat = window.setTimeout(endOsFileDrag, 1200);
}

let osFileDropBlocked = false;

/**
 * A modal (Settings) is open, so no drop can land: dragover says `none`,
 * which gives the not-allowed cursor and cancels the drop on macOS.
 */
export function setOsFileDropBlocked(blocked: boolean): void {
  osFileDropBlocked = blocked;
  if (typeof document === "undefined") return;
  if (blocked) document.documentElement.dataset.osFileDragBlocked = "1";
  else delete document.documentElement.dataset.osFileDragBlocked;
}

/**
 * Let the page receive a Finder drop.
 * `dropEffect` stays `copy` (the copy cursor), except while a modal blocks
 * attaching, when it is `none`. The drop event still reaches the draft.
 * This only stops the window from navigating to the file.
 */
export function claimOsFileDrag(
  event: {
    type: string;
    dataTransfer: DataTransfer | null;
    preventDefault(): void;
  },
  blocked: boolean = osFileDropBlocked,
): void {
  if (!shouldClaimOsFileDrag(event.dataTransfer)) return;
  event.preventDefault();
  if (event.type === "drop" || !event.dataTransfer) return;
  event.dataTransfer.dropEffect = blocked || osDragCancelled ? "none" : "copy";
}

/** Let the page receive OS file drops, and keep the window from opening the file itself. */
export function installOsFileDragGuard(): void {
  if (guardInstalled || typeof document === "undefined") return;
  guardInstalled = true;
  const guard = (event: DragEvent) => {
    claimOsFileDrag(event);
    if (event.type === "drop") {
      endOsFileDrag();
      // Keep the cancelled flag through this dispatch so bubble-phase drop
      // handlers still refuse it; clear once the drop has fully landed.
      if (osDragCancelled) {
        window.clearTimeout(cancelClearTimer);
        cancelClearTimer = window.setTimeout(clearOsDragCancelled, 0);
      }
    } else noteOsFileDrag(event);
  };
  // Esc during a Finder drag cancels it here even while the pointer is
  // still over the window: overlay clears, drop attaches nothing.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!cancelOsFileDrag()) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  document.addEventListener("dragenter", guard, true);
  document.addEventListener("dragover", guard, true);
  document.addEventListener("drop", guard, true);
  // The draft editor sets dropEffect to none after the capture pass. Set copy
  // again on the way out, without re-noting the target a second time.
  window.addEventListener("dragenter", claimOsFileDrag, false);
  window.addEventListener("dragover", claimOsFileDrag, false);
  document.addEventListener("dragleave", (event) => {
    // Leaving the window: no related target and the pointer is outside the viewport.
    if (event.relatedTarget) return;
    const { clientX: x, clientY: y } = event;
    if (x <= 0 || y <= 0 || x >= window.innerWidth || y >= window.innerHeight) endOsFileDrag();
  }, true);
  document.addEventListener(
    "dragend",
    () => {
      endOsFileDrag();
      clearOsDragCancelled();
    },
    true,
  );
}
