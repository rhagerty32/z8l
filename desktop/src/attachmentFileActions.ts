import { dismissActionToast, pushActionToast } from "./actionToast";
import { desktopAPI } from "./desktopApi";
import { saveDownloadedFile } from "./downloadSave";
import { actions } from "./store";
import type { Attachment, Message } from "./types";

function drivePath(value: string | undefined): string {
  if (!value || value.startsWith("data:") || value.startsWith("blob:")) return "";
  if (value.startsWith("file://")) {
    try {
      return decodeURI(value.slice("file://".length));
    } catch {
      return "";
    }
  }
  return value.startsWith("/") ? value : "";
}

async function withBytes(file: Attachment, message?: Message): Promise<Attachment | null> {
  const { loadAttachmentDataURL, remoteAttachmentError } = await import("./components/AttachmentViews");
  const dataURL = await loadAttachmentDataURL(file, message);
  if (!dataURL && !file.dataURL && !file.fileURL) {
    const error = remoteAttachmentError(file);
    if (error) pushActionToast({ verb: error, undoable: false, tone: "error" });
  }
  if (dataURL) return { ...file, dataURL };
  if (file.dataURL || file.fileURL) return file;
  return null;
}

/** Fetch if needed, then save. Returns the saved path, or null. A slow fetch shows a bar. */
export async function downloadAttachment(file: Attachment, message?: Message): Promise<string | null> {
  const id = `download:${file.id}`;
  const name = file.filename || "attachment";
  const local = Boolean(file.dataURL || file.fileURL);
  let showedBar = false;
  const slow = window.setTimeout(() => {
    showedBar = true;
    pushActionToast({
      id,
      verb: `Downloading ${name}`,
      undoable: false,
      tone: "busy",
      progress: "indeterminate",
    });
  }, local ? 800 : 280);
  try {
    const ready = await withBytes(file, message);
    const src = ready?.dataURL ?? ready?.fileURL;
    window.clearTimeout(slow);
    if (showedBar) dismissActionToast(id);
    if (!ready || !src) return null;
    return await saveDownloadedFile(src, ready.filename || name);
  } catch {
    window.clearTimeout(slow);
    if (showedBar) dismissActionToast(id);
    return null;
  }
}

const DRIVE_FILE_URL = /^https:\/\/drive\.google\.com\/file\/d\/[^/?#]+\/view(?:[?#].*)?$/;

function openDriveFile(url: string) {
  if (!DRIVE_FILE_URL.test(url)) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Save one message file into a Drive folder the user picked. */
export async function saveAttachmentToDrive(
  file: Attachment,
  message: Message | undefined,
  folder: { id: string; name: string },
): Promise<void> {
  const api = desktopAPI();
  if (!api?.driveUpload) {
    pushActionToast({ verb: "Google Drive is not connected", undoable: false, tone: "error" });
    return;
  }
  const ready = await withBytes(file, message);
  const dataURL = ready?.dataURL;
  const filePath = drivePath(ready?.fileURL);
  if (!ready || (!dataURL && !filePath)) {
    pushActionToast({ verb: "Couldn't read that file", undoable: false, tone: "error" });
    return;
  }
  const id = `drive-save:${file.id}`;
  pushActionToast({
    id,
    verb: `Saving ${ready.filename || "file"} to Drive`,
    undoable: false,
    tone: "busy",
    progress: "indeterminate",
  });
  try {
    const result = await api.driveUpload({
      uploadId: crypto.randomUUID(),
      ...(filePath ? { filePath } : { dataURL, filename: ready.filename }),
      parentId: folder.id,
      readers: [],
    });
    dismissActionToast(id);
    if (!result.ok) {
      pushActionToast({ verb: result.error || "Couldn't save to Drive", undoable: false, tone: "error" });
      return;
    }
    const url = DRIVE_FILE_URL.test(result.url) ? result.url : "";
    pushActionToast({
      verb: `Saved to ${folder.name}`,
      undoable: false,
      ttlMs: 8000,
      ...(url ? { action: { label: "Open", run: () => openDriveFile(url) } } : {}),
    });
  } catch {
    dismissActionToast(id);
    pushActionToast({ verb: "Couldn't save to Drive", undoable: false, tone: "error" });
  }
}

export async function forwardAttachment(file: Attachment, message?: Message) {
  const ready = await withBytes(file, message);
  if (!ready) {
    pushActionToast({ verb: "Couldn't forward", undoable: false, tone: "error" });
    return;
  }
  actions().beginCompose({
    attachments: [ready],
    subject: ready.filename ? `Fwd: ${ready.filename}` : "",
  });
}

/** Open the thread and add the file to its reply draft. `stay` keeps a subthread from becoming the main thread. */
export async function placeAttachmentOnThread(threadID: string, file: Attachment, message?: Message, stay = false) {
  if (!stay) actions().selectConversation(threadID);
  const ready = await withBytes(file, message);
  if (!ready) {
    pushActionToast({ verb: "Couldn't attach file", undoable: false, tone: "error" });
    return;
  }
  actions().addDraftAttachment(threadID, ready);
}
