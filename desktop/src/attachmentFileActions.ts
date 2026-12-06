import { pushActionToast } from "./actionToast";
import { actions } from "./store";
import type { Attachment, Message } from "./types";

async function withBytes(file: Attachment, message?: Message): Promise<Attachment | null> {
  const { loadAttachmentDataURL } = await import("./components/AttachmentViews");
  const dataURL = await loadAttachmentDataURL(file, message);
  if (dataURL) return { ...file, dataURL };
  if (file.dataURL || file.fileURL) return file;
  return null;
}

export async function downloadAttachment(file: Attachment, message?: Message) {
  const ready = await withBytes(file, message);
  const src = ready?.dataURL ?? ready?.fileURL;
  if (!ready || !src) {
    pushActionToast({ verb: "Couldn't download", undoable: false, tone: "error" });
    return;
  }
  const a = document.createElement("a");
  a.href = src;
  a.download = ready.filename;
  a.rel = "noreferrer";
  a.click();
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

/** Open the thread and add the file to its reply draft. */
export async function placeAttachmentOnThread(threadID: string, file: Attachment, message?: Message) {
  actions().selectConversation(threadID);
  const ready = await withBytes(file, message);
  if (!ready) {
    pushActionToast({ verb: "Couldn't attach file", undoable: false, tone: "error" });
    return;
  }
  actions().addDraftAttachment(threadID, ready);
}
