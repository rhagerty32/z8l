import { desktopAPI } from "./desktopApi.ts";

/** Sync drags carry bytes only up to this data-URL size. Larger files are staged ahead of the gesture. */
const SYNC_DATA_URL_CAP = 12_000_000;

export type AttachmentFileStage = {
  id: string;
  filename: string;
  dataURL?: string;
  gmailMessageID?: string;
  gmailAttachmentID?: string;
};

const ready = new Set<string>();
const pending = new Map<string, Promise<boolean>>();

function api() {
  if (typeof window === "undefined") return null;
  return desktopAPI();
}

/** Write the file to a temp path so the drag can start without waiting on the network. */
export function primeAttachmentFileDrag(request: AttachmentFileStage): void {
  if (!request.id || ready.has(request.id) || pending.has(request.id)) return;
  const bridge = api();
  if (!bridge?.stageAttachmentFile) return;
  const job = bridge
    .stageAttachmentFile(request)
    .then((ok) => {
      if (ok) ready.add(request.id);
      return ok;
    })
    .finally(() => {
      pending.delete(request.id);
    });
  pending.set(request.id, job);
}

export function canStartNativeAttachmentDrag(id: string, dataURL?: string): boolean {
  if (ready.has(id)) return true;
  return Boolean(dataURL?.startsWith("data:") && dataURL.length <= SYNC_DATA_URL_CAP && api()?.startAttachmentFileDrag);
}

/** Copy into Downloads and start the native file drag. Call during dragstart. */
export function beginNativeAttachmentDrag(request: AttachmentFileStage): boolean {
  const bridge = api();
  if (!bridge?.startAttachmentFileDrag) return false;
  const sendBytes = !ready.has(request.id) && request.dataURL && request.dataURL.length <= SYNC_DATA_URL_CAP;
  const ok =
    bridge.startAttachmentFileDrag({
      id: request.id,
      filename: request.filename,
      dataURL: sendBytes ? request.dataURL : undefined,
    }) === true;
  if (ok) ready.add(request.id);
  return ok;
}
