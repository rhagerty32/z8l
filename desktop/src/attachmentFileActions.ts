import { dismissActionToast, pushActionToast } from "./actionToast";
import { actions } from "./store";
import type { Attachment, Message } from "./types";

async function withBytes(file: Attachment, message?: Message): Promise<Attachment | null> {
  const { loadAttachmentDataURL } = await import("./components/AttachmentViews");
  const dataURL = await loadAttachmentDataURL(file, message);
  if (dataURL) return { ...file, dataURL };
  if (file.dataURL || file.fileURL) return file;
  return null;
}

function saveFile(src: string, filename: string) {
  const a = document.createElement("a");
  a.href = src;
  a.download = filename;
  a.rel = "noreferrer";
  a.click();
}

/** Fetch if needed, then save. A slow fetch shows a bar; a finished save confirms. */
export async function downloadAttachment(file: Attachment, message?: Message) {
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
    if (!ready || !src) {
      if (showedBar) dismissActionToast(id);
      pushActionToast({ verb: "Couldn't download", undoable: false, tone: "error" });
      return;
    }
    saveFile(src, ready.filename);
    pushActionToast({ id, verb: `Downloaded ${name}`, undoable: false });
  } catch {
    window.clearTimeout(slow);
    if (showedBar) dismissActionToast(id);
    pushActionToast({ verb: "Couldn't download", undoable: false, tone: "error" });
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
