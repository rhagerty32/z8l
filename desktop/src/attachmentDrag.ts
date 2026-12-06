import { desktopAPI } from "./desktopApi.ts";
import type { Attachment, Message } from "./types.ts";

/** Custom drag type for a message attachment being dropped onto a thread. */
export const ATTACHMENT_DRAG_TYPE = "application/x-z8l-attachment";

export type AttachmentDrag = {
  file: Attachment;
  message?: Message;
};

/** Gmail bytes are refetched in the other window. Inline bytes stay under this cap. */
const DATA_URL_CAP = 1_500_000;

let current: AttachmentDrag | null = null;
/** Drag started in this window or published from another one (a popped-out thread). */
let shared: AttachmentDrag | null = null;
let listening = false;

export function beginAttachmentDrag(data: DataTransfer | null, drag: AttachmentDrag) {
  listenForSharedDrag();
  current = drag;
  const portable = portableDrag(drag);
  shared = portable;
  dragAPI()?.publishAttachmentDrag?.(portable);
  if (!data) return;
  const json = JSON.stringify(portable);
  setDragData(data, ATTACHMENT_DRAG_TYPE, json);
  setDragData(data, "text/plain", drag.file.filename);
  setDragData(data, "text/html", `<a data-z8l-attachment="${encodeURIComponent(json)}"></a>`);
  data.effectAllowed = "copy";
}

export function hasAttachmentDrag(data: DataTransfer | null): boolean {
  if (!current || !data) return false;
  return Array.from(data.types).includes(ATTACHMENT_DRAG_TYPE);
}

export function currentAttachmentDrag(): AttachmentDrag | null {
  return current;
}

/** The attachment being dragged, including one that started in another window. */
export function attachmentDragFromEvent(data: DataTransfer | null): AttachmentDrag | null {
  if (current && hasAttachmentDrag(data)) return current;
  const carried = readDragPayload(data);
  if (carried) return carried;
  return shared;
}

export function endAttachmentDrag() {
  current = null;
  shared = null;
  dragAPI()?.endAttachmentDrag?.();
}

/** Another window started or finished an attachment drag. */
export function receiveSharedAttachmentDrag(drag: AttachmentDrag | null) {
  shared = drag;
}

function dragAPI() {
  if (typeof window === "undefined") return null;
  return desktopAPI();
}

function listenForSharedDrag() {
  if (listening) return;
  const api = dragAPI();
  if (!api?.onAttachmentDrag || !api.onAttachmentDragEnd) return;
  listening = true;
  api.onAttachmentDrag((drag) => {
    shared = drag;
  });
  api.onAttachmentDragEnd(() => {
    shared = null;
  });
}

listenForSharedDrag();

function portableDrag(drag: AttachmentDrag): AttachmentDrag {
  const file: Attachment = { ...drag.file };
  if (file.gmailAttachmentID) {
    delete file.dataURL;
    delete file.fileURL;
  } else {
    if (file.fileURL && !/^https?:/i.test(file.fileURL)) delete file.fileURL;
    if (file.dataURL && file.dataURL.length > DATA_URL_CAP) delete file.dataURL;
  }
  if (!file.gmailMessageID && drag.message?.gmailMessageID) file.gmailMessageID = drag.message.gmailMessageID;
  if (!drag.message) return { file };
  const needsBody = !file.gmailAttachmentID && !file.dataURL;
  const message: Message = {
    id: drag.message.id,
    conversationID: drag.message.conversationID,
    from: drag.message.from,
    sentAt: drag.message.sentAt,
    body: needsBody ? drag.message.body.slice(0, 400_000) : "",
    recipientEmails: drag.message.recipientEmails,
    attachments: [],
    gmailMessageID: drag.message.gmailMessageID,
    htmlBody: needsBody ? drag.message.htmlBody?.slice(0, 400_000) : undefined,
  };
  return { file, message };
}

function setDragData(data: DataTransfer, type: string, value: string) {
  try {
    data.setData(type, value);
  } catch {
    /* The drag clipboard rejects oversized payloads. The shared drag still crosses windows. */
  }
}

function readDragData(data: DataTransfer, type: string): string {
  try {
    return data.getData(type);
  } catch {
    return "";
  }
}

function parseDrag(raw: string): AttachmentDrag | null {
  if (!raw.startsWith("{") || raw.length > DATA_URL_CAP + 100_000) return null;
  try {
    const value = JSON.parse(raw) as AttachmentDrag;
    if (!value?.file || typeof value.file.id !== "string" || typeof value.file.filename !== "string") return null;
    if (value.file.kind !== "image" && value.file.kind !== "file") return null;
    return value;
  } catch {
    return null;
  }
}

function readDragPayload(data: DataTransfer | null): AttachmentDrag | null {
  if (!data) return null;
  const direct = parseDrag(readDragData(data, ATTACHMENT_DRAG_TYPE));
  if (direct) return direct;
  const html = readDragData(data, "text/html");
  const encoded = html.match(/data-z8l-attachment="([^"]*)"/)?.[1];
  if (!encoded) return null;
  try {
    return parseDrag(decodeURIComponent(encoded));
  } catch {
    return null;
  }
}
