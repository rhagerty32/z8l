import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { pushActionToast } from "./actionToast";
import { placeAttachmentOnThread } from "./attachmentFileActions";
import { attachmentDragFromEvent, endAttachmentDrag, type AttachmentDrag } from "./attachmentDrag";
import {
  attachmentsFromLocalFiles,
  classifyThreadDrop,
  filesFromOsDrop,
  isBlockedLocalFile,
  previewOsDrag,
  type OsDragPreview,
  type ThreadDrop,
} from "./localFileDrop";
import { actions, getState } from "./store";

/** Prefer this window's copy of the message so bytes already cached here are reused. */
function dragInThisWindow(drag: AttachmentDrag): AttachmentDrag {
  const conversationID = drag.message?.conversationID;
  const messageID = drag.message?.id;
  if (!conversationID || !messageID) return drag;
  const message = getState().messages[conversationID]?.find((item) => item.id === messageID);
  if (!message) return drag;
  const local = message.attachments.find((item) => item.id === drag.file.id);
  if (!local) return { ...drag, message };
  return {
    file: {
      ...local,
      dataURL: local.dataURL ?? drag.file.dataURL,
      fileURL: local.fileURL ?? drag.file.fileURL,
      gmailAttachmentID: local.gmailAttachmentID ?? drag.file.gmailAttachmentID,
      gmailMessageID: local.gmailMessageID ?? drag.file.gmailMessageID,
    },
    message,
  };
}

async function addOsFilesToThread(threadID: string, files: File[]): Promise<boolean> {
  const allowed = files.filter((file) => !isBlockedLocalFile(file));
  if (!allowed.length) return false;
  const added = await attachmentsFromLocalFiles(allowed);
  if (!added.length) {
    pushActionToast({ verb: "Couldn't attach file", undoable: false, tone: "error" });
    return false;
  }
  for (const file of added) actions().addDraftAttachment(threadID, file);
  const state = getState();
  if (state.selectedID !== threadID || state.composing) actions().selectConversation(threadID);
  return true;
}

export async function addOsFilesToCompose(files: File[]) {
  const allowed = files.filter((file) => !isBlockedLocalFile(file));
  if (!allowed.length) return false;
  const added = await attachmentsFromLocalFiles(allowed);
  if (!added.length) {
    pushActionToast({ verb: "Couldn't attach file", undoable: false, tone: "error" });
    return false;
  }
  const current = getState().compose.attachments ?? [];
  const next = current.slice();
  for (const file of added) {
    if (next.some((item) => item.filename === file.filename && item.dataURL === file.dataURL)) continue;
    next.push(file);
  }
  actions().patchCompose({ attachments: next });
  return true;
}

const emptyPreview: OsDragPreview = { count: 0, bytes: 0, blocked: false };

function useDropTarget(
  kindFor: (event: ReactDragEvent) => ThreadDrop | null,
  onAccept: (event: ReactDragEvent, kind: ThreadDrop) => void | boolean | Promise<boolean>,
) {
  const [over, setOver] = useState<ThreadDrop | null>(null);
  const [settling, setSettling] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [preview, setPreview] = useState<OsDragPreview>(emptyPreview);
  const settleTimer = useRef<number | undefined>(undefined);
  const phase = useRef<null | "leave" | "settle">(null);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  const cancelHold = () => {
    window.clearTimeout(settleTimer.current);
    phase.current = null;
    setLeaving(false);
    setSettling(false);
  };
  const take = (event: ReactDragEvent) => {
    const kind = kindFor(event);
    if (!kind) return null;
    event.preventDefault();
    return kind;
  };
  const remember = (event: ReactDragEvent, kind: ThreadDrop) => {
    if (kind === "file" || kind === "invalid") setPreview(previewOsDrag(event.dataTransfer));
  };
  const onDragEnter = (event: ReactDragEvent) => {
    const kind = take(event);
    if (!kind || kind === "reject") return;
    remember(event, kind);
    cancelHold();
    setOver(kind);
  };
  const onDragOver = (event: ReactDragEvent) => {
    const kind = take(event);
    if (!kind) return;
    event.dataTransfer.dropEffect = kind === "file" ? "copy" : "none";
    if (kind === "reject") {
      setOver(null);
      return;
    }
    remember(event, kind);
    if (phase.current === "leave") cancelHold();
    setOver(kind);
  };
  const onDragLeave = (event: ReactDragEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (phase.current === "settle") return;
    if (over !== "file" && over !== "invalid") {
      setOver(null);
      return;
    }
    phase.current = "leave";
    setLeaving(true);
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      phase.current = null;
      setLeaving(false);
      setOver(null);
    }, 120);
  };
  const onDrop = (event: ReactDragEvent) => {
    const kind = take(event);
    if (!kind || kind === "reject") {
      setOver(null);
      return;
    }
    event.stopPropagation();
    if (kind === "attachment") {
      setOver(null);
      void onAccept(event, kind);
      return;
    }
    remember(event, kind);
    setOver(kind);
    phase.current = "settle";
    setLeaving(false);
    setSettling(true);
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      phase.current = null;
      setSettling(false);
      setOver(null);
    }, 300);
    void onAccept(event, kind);
  };
  const shown = over === "file" || over === "invalid";
  return {
    over: over === "attachment",
    file: shown,
    invalid: over === "invalid",
    settling,
    leaving,
    preview,
    onDragEnter,
    onDragOver,
    onDragLeave,
    onDrop,
  };
}

/** Drop target for a thread: a message attachment from elsewhere, or a file from Finder. */
export function useAttachmentDrop(conversationID: string, options?: { files?: boolean; onLanded?: () => void }) {
  const files = options?.files ?? false;
  return useDropTarget(
    (event) => {
      const kind = classifyThreadDrop(event.dataTransfer, conversationID);
      if (kind !== "file") return kind;
      if (!files) return null;
      return previewOsDrag(event.dataTransfer).blocked ? "invalid" : "file";
    },
    (event, kind) => {
      if (kind === "invalid") return false;
      if (kind === "file") {
        const dropped = filesFromOsDrop(event.dataTransfer);
        if (previewOsDrag(event.dataTransfer).blocked || dropped.some(isBlockedLocalFile)) return false;
        return addOsFilesToThread(conversationID, dropped).then((ok) => {
          if (ok) options?.onLanded?.();
          return ok;
        });
      }
      const drag = attachmentDragFromEvent(event.dataTransfer);
      if (!drag || drag.message?.conversationID === conversationID) return;
      const ready = dragInThisWindow(drag);
      endAttachmentDrag();
      void placeAttachmentOnThread(conversationID, ready.file, ready.message);
    },
  );
}

/** Drop target for the new-message draft. */
export function useComposeFileDrop(onLanded?: () => void) {
  return useDropTarget(
    (event) => {
      if (classifyThreadDrop(event.dataTransfer, "") !== "file") return null;
      return previewOsDrag(event.dataTransfer).blocked ? "invalid" : "file";
    },
    (event, kind) => {
      if (kind !== "file") return false;
      const dropped = filesFromOsDrop(event.dataTransfer);
      if (previewOsDrag(event.dataTransfer).blocked || dropped.some(isBlockedLocalFile)) return false;
      return addOsFilesToCompose(dropped).then((ok) => {
        if (ok) onLanded?.();
        return ok;
      });
    },
  );
}
