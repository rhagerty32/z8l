import { dismissActionToast, pushActionToast } from "./actionToast";
import { saveDownloadedFile } from "./downloadSave";
import { actions } from "./store";
import type { Attachment, Message } from "./types";

async function withBytes(file: Attachment, message?: Message): Promise<Attachment | null> {
  const { loadAttachmentDataURL } = await import("./components/AttachmentViews");
  const dataURL = await loadAttachmentDataURL(file, message);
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
