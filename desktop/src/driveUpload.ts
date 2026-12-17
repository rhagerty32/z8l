import { patchAppPrefs, getAppPrefs } from "./appPrefs.ts";
import { pushActionToast } from "./actionToast.ts";
import { askDriveFolder, type DriveFolderChoice, type DriveReader, type DriveShare } from "./driveFolderAsk.ts";
import { desktopAPI } from "./desktopApi.ts";
import { driveFileIds } from "./driveDrop.ts";
import { getReplyDraft, replyDrafts, setReplyDraft } from "./replyDrafts.ts";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
}

function driveLinkHtml(name: string, url: string, rejected: string[]): string {
  const link = `<a href="${escapeHtml(url)}">${escapeHtml(name)}</a>`;
  const note = rejected.length ? `<p>Not shared with: ${escapeHtml(rejected.join(", "))}</p>` : "";
  return `${link}${note}`;
}

async function folderForAlways(): Promise<DriveFolderChoice | null> {
  const prefs = getAppPrefs();
  if (prefs.driveFolder) return prefs.driveFolder;
  const created = await desktopAPI()?.driveEnsureFolder?.("z8l");
  if (!created || !created.ok) {
    pushActionToast({ verb: created?.error || "Couldn't open Drive", undoable: false, tone: "error" });
    return null;
  }
  const folder = { id: created.id, name: created.name };
  patchAppPrefs({ driveFolder: folder });
  return folder;
}

function placeholderHtml(id: string, name: string): string {
  return `<span data-z8l-drive-upload="${escapeHtml(id)}" contenteditable="false" class="drive-inline-file is-wait"><span class="drive-inline-fill" aria-hidden="true"></span><span class="drive-inline-name">${escapeHtml(name)}</span></span>&#8203;`;
}

function paintDriveUpload(id: string, ratio: number) {
  const root = document.querySelector(`[data-z8l-drive-upload="${CSS.escape(id)}"]`);
  const fill = root?.querySelector(".drive-inline-fill");
  if (!(root instanceof HTMLElement) || !(fill instanceof HTMLElement)) return;
  root.classList.remove("is-wait");
  fill.style.width = `${Math.max(0, Math.min(100, Math.round(ratio * 100)))}%`;
}

const activeUploads = new Set<string>();
let progressListening = false;

function watchDriveUploadProgress() {
  if (progressListening) return;
  progressListening = true;
  desktopAPI()?.onDriveUploadProgress?.((progress) => {
    if (progress.total <= 0) return;
    const ratio = progress.loaded / progress.total;
    const id = progress.uploadId;
    if (id) {
      paintDriveUpload(id, ratio);
      return;
    }
    for (const job of activeUploads) paintDriveUpload(job, ratio);
  });
}

function morphDriveChip(threadID: string, id: string, name: string, url: string, rejected: string[]) {
  const node = document.querySelector(`[data-z8l-drive-upload="${CSS.escape(id)}"]`);
  const editor = node?.closest("[data-composer-field='body']");
  if (!(node instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
    swapDrivePlaceholder(threadID, id, driveLinkHtml(name, url, rejected));
    return;
  }
  const fill = node.querySelector(".drive-inline-fill");
  if (fill instanceof HTMLElement) fill.style.width = "100%";
  node.classList.remove("is-wait");
  node.classList.add("is-done");
  window.setTimeout(() => {
    if (!node.isConnected || !editor.isConnected) {
      swapDrivePlaceholder(threadID, id, driveLinkHtml(name, url, rejected));
      return;
    }
    const link = document.createElement("a");
    link.href = url;
    link.textContent = name;
    node.replaceWith(link);
    if (rejected.length) {
      const note = document.createElement("p");
      note.textContent = `Not shared with: ${rejected.join(", ")}`;
      link.after(note);
    }
    replyDrafts.edit(threadID, editor.innerHTML);
  }, 260);
}

function swapDrivePlaceholder(threadID: string, id: string, html: string) {
  const node = document.querySelector(`[data-z8l-drive-upload="${CSS.escape(id)}"]`);
  const editor = node?.closest("[data-composer-field='body']");
  if (node && editor instanceof HTMLElement && node.parentNode) {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    const fragment = document.createDocumentFragment();
    while (holder.firstChild) fragment.appendChild(holder.firstChild);
    node.parentNode.insertBefore(fragment, node);
    node.remove();
    replyDrafts.edit(threadID, editor.innerHTML);
    return;
  }
  const current = getReplyDraft(threadID);
  const pattern = new RegExp(`<(p|span)[^>]*data-z8l-drive-upload="${id}"[\\s\\S]*?</\\1>`, "i");
  setReplyDraft(threadID, pattern.test(current) ? current.replace(pattern, html) : `${current}${html}`);
}

async function uploadOne(threadID: string, file: File, id: string, shares: DriveShare[], folder: DriveFolderChoice): Promise<boolean> {
  const api = desktopAPI();
  const filePath = api?.pathForDroppedFile?.(file) ?? "";
  if (!api?.driveUpload || !filePath) {
    swapDrivePlaceholder(threadID, id, "");
    pushActionToast({ verb: "Couldn't read that file", undoable: false, tone: "error" });
    return false;
  }
  const result = await api.driveUpload({ uploadId: id, filePath, parentId: folder.id, readers: shares });
  if (!result.ok) {
    swapDrivePlaceholder(threadID, id, "");
    pushActionToast({ verb: result.error || "Couldn't upload that file", undoable: false, tone: "error" });
    return false;
  }
  morphDriveChip(threadID, id, result.name, result.url, result.rejected);
  return true;
}

async function uploadInto(threadID: string, files: File[], shares: DriveShare[], folder: DriveFolderChoice): Promise<boolean> {
  const api = desktopAPI();
  if (!api?.driveUpload || !api.pathForDroppedFile) {
    pushActionToast({ verb: "Couldn't upload that file", undoable: false, tone: "error" });
    return false;
  }
  watchDriveUploadProgress();
  const jobs = files.map((file) => ({ file, id: crypto.randomUUID() }));
  for (const job of jobs) activeUploads.add(job.id);
  setReplyDraft(threadID, `${getReplyDraft(threadID)}${jobs.map((job) => placeholderHtml(job.id, job.file.name)).join("")}`);
  try {
    const results = await Promise.all(jobs.map((job) => uploadOne(threadID, job.file, job.id, shares, folder)));
    return results.some(Boolean);
  } finally {
    for (const job of jobs) activeUploads.delete(job.id);
  }
}

/** Upload Finder files to Drive and put the file name, as a link, in the reply draft. */
export async function uploadDroppedFiles(threadID: string, files: File[], readers: DriveReader[]): Promise<boolean> {
  if (!files.length) return false;
  const api = desktopAPI();
  if (!api?.driveUpload || !api.pathForDroppedFile) {
    pushActionToast({ verb: "Couldn't upload that file", undoable: false, tone: "error" });
    return false;
  }
  const label = files.length === 1 ? files[0]!.name : `${files.length} files`;
  const viewShares = readers.map((person) => ({ email: person.email, role: "reader" as const }));
  const upload = (folder: DriveFolderChoice, shares: DriveShare[]) => uploadInto(threadID, files, shares, folder);
  if (getAppPrefs().driveFolderMode === "ask" || readers.length > 0) {
    return askDriveFolder({ fileLabel: label, readers, upload });
  }
  const folder = await folderForAlways();
  if (!folder) return false;
  return upload(folder, viewShares);
}

const shareTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function syncDriveShares(threadID: string, readers: string[]): Promise<void> {
  const fileIds = driveFileIds(getReplyDraft(threadID));
  if (!fileIds.length) return;
  const result = await desktopAPI()?.driveSyncShare?.({ fileIds, readers });
  if (result && !result.ok) {
    pushActionToast({ verb: result.error || "Couldn't update sharing", undoable: false, tone: "error" });
  }
}

/** Match Drive readers to the current To and Cc after the recipient list settles. */
export function scheduleDriveShareSync(threadID: string, readers: string[]): void {
  const existing = shareTimers.get(threadID);
  if (existing) clearTimeout(existing);
  shareTimers.set(
    threadID,
    setTimeout(() => {
      shareTimers.delete(threadID);
      void syncDriveShares(threadID, readers);
    }, 400),
  );
}
