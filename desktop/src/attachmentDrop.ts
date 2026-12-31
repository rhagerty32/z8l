import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { pushActionToast } from "./actionToast";
import { attachOrDrive, dropSide, type DropSide } from "./driveDrop";
import { uploadDroppedFiles } from "./driveUpload";
import type { DriveReader } from "./driveFolderAsk";
import { placeAttachmentOnThread } from "./attachmentFileActions";
import { attachmentDragFromEvent, endAttachmentDrag, type AttachmentDrag } from "./attachmentDrag";
import {
  OS_FILE_DRAG_CANCELLED_EVENT,
  attachmentsFromLocalFiles,
  classifyThreadDrop,
  isOsFileDragCancelled,
  previewOsDrag,
  readOsDrop,
  shouldClaimOsFileDrag,
  type OsDragPreview,
  type ThreadDrop,
} from "./localFileDrop";
import { actions, getState } from "./store";
import { threadOpenedByFileDrop } from "./threadFileDrop";
import { requestComposerCommand } from "./composerCommands";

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

function refuseDrop(refusal: "folder" | "program" | null, tooLarge: boolean): boolean {
  const verb = tooLarge
    ? "That file is too large to attach"
    : refusal === "folder"
      ? "Folders can't be attached"
      : refusal === "program"
        ? "That file can't be attached"
        : "Couldn't attach file";
  pushActionToast({ verb, undoable: false, tone: "error" });
  return false;
}

async function addOsFilesToThread(
  threadID: string,
  files: File[],
  refusal: "folder" | "program" | null = null,
  stay = false,
): Promise<boolean> {
  if (!files.length) return refuseDrop(refusal, false);
  const { added, tooLarge } = await attachmentsFromLocalFiles(files);
  if (!added.length) return refuseDrop(refusal, tooLarge);
  for (const file of added) actions().addDraftAttachment(threadID, file);
  const state = getState();
  if (state.spacesOpen) actions().closeSpaces();
  // A subthread is already on screen. Opening it as the main thread removes the return bar.
  if (
    threadOpenedByFileDrop({
      stay,
      selectedID: state.selectedID,
      composing: state.composing,
      threadID,
    })
  ) {
    actions().selectConversation(threadID);
  }
  // Land in the reply box with the file ready; nothing sends until Ryan does.
  window.requestAnimationFrame(() => requestComposerCommand("open"));
  return true;
}

export async function addOsFilesToCompose(files: File[], refusal: "folder" | "program" | null = null) {
  if (!files.length) return refuseDrop(refusal, false);
  const { added, tooLarge } = await attachmentsFromLocalFiles(files);
  if (!added.length) return refuseDrop(refusal, tooLarge);
  const current = getState().compose.attachments ?? [];
  const next = current.slice();
  for (const file of added) {
    if (next.some((item) => item.filename === file.filename && item.dataURL === file.dataURL)) continue;
    next.push(file);
  }
  actions().patchCompose({ attachments: next });
  return true;
}

function placeUnclaimedOsDrop(data: DataTransfer | null): void {
  if (isOsFileDragCancelled()) return;
  if (!data || !shouldClaimOsFileDrag(data)) return;
  const dropped = readOsDrop(data);
  const state = getState();
  if (state.settingsOpen) {
    // The can't-drop overlay already said so; dropping does nothing, no toast.
    return;
  }
  if (state.composing) {
    void addOsFilesToCompose(dropped.files, dropped.refusal);
    return;
  }
  if (state.selectedID) {
    void addOsFilesToThread(state.selectedID, dropped.files, dropped.refusal);
    return;
  }
  // Nothing open: start a new message with the file already attached.
  if (!state.account && !state.uiPreview) {
    pushActionToast({ verb: "Sign in to attach that file", undoable: false, tone: "error" });
    return;
  }
  if (state.spacesOpen) actions().closeSpaces();
  actions().beginCompose();
  void addOsFilesToCompose(dropped.files, dropped.refusal).then((ok) => {
    if (ok) window.requestAnimationFrame(() => requestComposerCommand("open"));
  });
}

let unclaimedInstalled = false;

/** A Finder drop that missed a row still attaches to the open draft. */
export function installUnclaimedOsFileDrop(): void {
  if (unclaimedInstalled || typeof document === "undefined") return;
  unclaimedInstalled = true;
  document.addEventListener(
    "drop",
    (event) => {
      if ((event as DragEvent & { __z8lOsDrop?: boolean }).__z8lOsDrop) return;
      placeUnclaimedOsDrop(event.dataTransfer);
    },
    false,
  );
}

const emptyPreview: OsDragPreview = { count: 0, bytes: 0, blocked: false, maxBytes: 0 };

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
  // Esc cancelled the drag: drop the local highlight at once, not on leave.
  useEffect(() => {
    const onCancelled = () => {
      window.clearTimeout(settleTimer.current);
      phase.current = null;
      setLeaving(false);
      setSettling(false);
      setOver(null);
    };
    window.addEventListener(OS_FILE_DRAG_CANCELLED_EVENT, onCancelled);
    return () => window.removeEventListener(OS_FILE_DRAG_CANCELLED_EVENT, onCancelled);
  }, []);
  const cancelHold = () => {
    window.clearTimeout(settleTimer.current);
    if (phase.current === null) return;
    phase.current = null;
    setLeaving(false);
    setSettling(false);
  };
  const take = (event: ReactDragEvent) => {
    const kind = kindFor(event);
    if (!kind) {
      // Cancelled (Esc) OS drag: claim it as no-drop so nothing re-lights.
      if (isOsFileDragCancelled()) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      }
      return null;
    }
    event.preventDefault();
    return kind;
  };
  const remember = (event: ReactDragEvent, kind: ThreadDrop) => {
    if (kind !== "file" && kind !== "invalid") return;
    const next = previewOsDrag(event.dataTransfer);
    // dragover fires at display rate; a fresh object here re-rendered the
    // whole row every event even though the preview never changed.
    setPreview((prev) =>
      prev.count === next.count &&
      prev.bytes === next.bytes &&
      prev.blocked === next.blocked &&
      prev.maxBytes === next.maxBytes
        ? prev
        : next,
    );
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
    // Finder/Electron often report no related target mid-drag. Only leave
    // when the pointer is actually outside this target, or the overlay
    // flickers off while parked over the pane.
    if (!next) {
      const rect = event.currentTarget.getBoundingClientRect();
      const { clientX: x, clientY: y } = event;
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return;
    }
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
    (event.nativeEvent as DragEvent & { __z8lOsDrop?: boolean }).__z8lOsDrop = true;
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
export function useAttachmentDrop(
  conversationID: string,
  options?: { files?: boolean; drive?: boolean; stay?: boolean; readers?: () => DriveReader[]; onLanded?: () => void },
) {
  const files = options?.files ?? false;
  const drive = options?.drive ?? false;
  const [side, setSide] = useState<DropSide>("attach");
  const noteSide = (event: ReactDragEvent) => {
    if (!drive) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setSide(dropSide(event.clientX, rect.left, rect.width));
  };
  const target = useDropTarget(
    (event) => {
      const kind = classifyThreadDrop(event.dataTransfer, conversationID);
      if (kind !== "file") return kind;
      if (!files) return null;
      return "file";
    },
    (event, kind) => {
      if (kind === "invalid") return false;
      if (kind === "file") {
        const dropped = readOsDrop(event.dataTransfer);
        if (!drive) {
          return addOsFilesToThread(conversationID, dropped.files, dropped.refusal, options?.stay).then((ok) => {
            if (ok) options?.onLanded?.();
            return ok;
          });
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const landed = dropSide(event.clientX, rect.left, rect.width);
        const attach: File[] = [];
        const upload: File[] = [];
        for (const file of dropped.files) {
          if (attachOrDrive(file.size, landed) === "drive") upload.push(file);
          else attach.push(file);
        }
        if (!attach.length && !upload.length) return addOsFilesToThread(conversationID, [], dropped.refusal, options?.stay);
        return (async () => {
          let ok = false;
          if (attach.length) ok = (await addOsFilesToThread(conversationID, attach, null, options?.stay)) || ok;
          if (upload.length) ok = (await uploadDroppedFiles(conversationID, upload, options?.readers?.() ?? [])) || ok;
          if (ok) options?.onLanded?.();
          return ok;
        })();
      }
      const drag = attachmentDragFromEvent(event.dataTransfer);
      if (!drag || drag.message?.conversationID === conversationID) return;
      const ready = dragInThisWindow(drag);
      endAttachmentDrag();
      void placeAttachmentOnThread(conversationID, ready.file, ready.message, options?.stay);
    },
  );
  return {
    ...target,
    side,
    drive,
    onDragEnter: (event: ReactDragEvent) => {
      noteSide(event);
      target.onDragEnter(event);
    },
    onDragOver: (event: ReactDragEvent) => {
      noteSide(event);
      target.onDragOver(event);
    },
  };
}

/** Drop target for the new-message draft. */
export function useComposeFileDrop(onLanded?: () => void) {
  return useDropTarget(
    (event) => {
      if (classifyThreadDrop(event.dataTransfer, "") !== "file") return null;
      return "file";
    },
    (event, kind) => {
      if (kind !== "file") return false;
      const dropped = readOsDrop(event.dataTransfer);
      return addOsFilesToCompose(dropped.files, dropped.refusal).then((ok) => {
        if (ok) onLanded?.();
        return ok;
      });
    },
  );
}
