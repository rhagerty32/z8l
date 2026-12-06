import { useState, type DragEvent as ReactDragEvent } from "react";
import { placeAttachmentOnThread } from "./attachmentFileActions";
import { attachmentDragFromEvent, endAttachmentDrag, type AttachmentDrag } from "./attachmentDrag";
import { getState } from "./store";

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

/** Drop target for a thread other than the one the file already belongs to. */
export function useAttachmentDrop(conversationID: string) {
  const [over, setOver] = useState(false);
  const accepts = (event: ReactDragEvent) => {
    const drag = attachmentDragFromEvent(event.dataTransfer);
    return Boolean(drag) && drag?.message?.conversationID !== conversationID;
  };
  const onDragEnter = (event: ReactDragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    setOver(true);
  };
  const onDragOver = (event: ReactDragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setOver(true);
  };
  const onDragLeave = (event: ReactDragEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setOver(false);
  };
  const onDrop = (event: ReactDragEvent) => {
    const drag = attachmentDragFromEvent(event.dataTransfer);
    setOver(false);
    if (!drag || drag.message?.conversationID === conversationID) return;
    event.preventDefault();
    event.stopPropagation();
    const ready = dragInThisWindow(drag);
    endAttachmentDrag();
    void placeAttachmentOnThread(conversationID, ready.file, ready.message);
  };
  return { over, onDragEnter, onDragOver, onDragLeave, onDrop };
}
