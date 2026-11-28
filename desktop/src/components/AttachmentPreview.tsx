import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { stepPersonItem } from "../personPopoverNav";
import type { ShortcutBinding } from "../shortcuts";
import { actions } from "../store";
import { attachPreview, attachPreviewFocusKey } from "../uiPreview";
import type { Attachment, Message } from "../types";
import {
  attachmentMetaLine,
  attachmentTypeLabel,
  fetchGmailAttachment,
  isGmailRemoteAttachment,
  mimeFromSrc,
} from "./AttachmentViews";
import { restoreContextMenuFocus } from "./ContextMenu";
import { EmptyState } from "./EmptyState";
import { ShortcutKeys } from "./ShortcutHint";

/** The attachment viewer modal. Loaded on first open, so it stays out of the startup chunk. */
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const LEFT_BINDING: ShortcutBinding = { key: "arrowleft" };
const RIGHT_BINDING: ShortcutBinding = { key: "arrowright" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

function attachActionChips(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-attach-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

function attachFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const chips = attachActionChips(root);
  const extras = Array.from(root.querySelectorAll<HTMLElement>(".attach-preview-body iframe, .attach-preview-body a")).filter(
    (el) => !chips.includes(el),
  );
  return [...chips, ...extras];
}
function downloadLocal(src: string, filename: string) {
  const a = document.createElement("a");
  a.href = src;
  a.download = filename;
  a.rel = "noreferrer";
  a.click();
}


function isPdfAttachment(file: Attachment, src: string | null): boolean {
  if (file.filename.toLowerCase().endsWith(".pdf")) return true;
  const mime = mimeFromSrc(src);
  return mime === "application/pdf";
}

function typeLabel(file: Attachment, src: string | null): string {
  const mime = mimeFromSrc(src);
  if (mime) return mime;
  const dot = file.filename.lastIndexOf(".");
  if (dot > 0) return file.filename.slice(dot + 1).toUpperCase();
  return file.kind === "image" ? "Image" : "File";
}


export function AttachmentPreview({
  attachment,
  message,
  src,
  returnFocus,
  onClose,
}: {
  attachment: Attachment;
  message?: Message;
  src: string | null;
  /** Opener that receives focus and the presence ring after Escape or keyboard Close. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(returnFocus ?? null);
  returnFocusRef.current = returnFocus ?? null;
  const previewSeed = useRef(attachPreview()).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [loadedSrc, setLoadedSrc] = useState<string | null>(src);
  const [status, setStatus] = useState<"ready" | "loading" | "error">(src ? "ready" : "loading");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const threadID = message?.conversationID ?? null;
  const previewSrc = loadedSrc ?? src;
  const pdf = Boolean(previewSrc) && isPdfAttachment(attachment, previewSrc);
  const image = Boolean(previewSrc) && (attachment.kind === "image" || Boolean(mimeFromSrc(previewSrc)?.startsWith("image/")));
  const canDownload = Boolean(previewSrc);

  const close = (restore: boolean) => {
    const target = restore ? (returnFocusRef.current ?? restoreRef.current) : null;
    onCloseRef.current();
    if (target) restoreContextMenuFocus(target);
  };

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === dialogRef.current || dialogRef.current?.contains(active)) return;
    restoreRef.current = active;
  }, []);

  useLayoutEffect(() => {
    const chips = attachActionChips(dialogRef.current);
    const seededKey = attachPreviewFocusKey(previewSeed);
    const seeded = seededKey ? chips.find((el) => el.dataset.attachKey === seededKey) : null;
    const first = seeded ?? chips[0] ?? null;
    const target = first ?? dialogRef.current;
    target?.focus({ preventScroll: true });
    if (first) setSelectedKey(first.dataset.attachKey ?? null);
    const id = window.requestAnimationFrame(() => {
      if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [previewSeed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (event.key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      const focusables = attachFocusables(dialogRef.current);
      if (!focusables.length) {
        dialogRef.current?.focus({ preventScroll: true });
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = target ? focusables.indexOf(target) : -1;
      const next = focusables[stepPersonItem(focusables.length, active, "Tab", event.shiftKey)];
      next?.focus({ preventScroll: true });
      if (next?.dataset.attachKey) setSelectedKey(next.dataset.attachKey);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (src) {
      setLoadedSrc(src);
      setStatus("ready");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    void fetchGmailAttachment(attachment, message).then((result) => {
      if (cancelled) return;
      if (result?.dataURL) {
        setLoadedSrc(result.dataURL);
        setStatus("ready");
        return;
      }
      setStatus("error");
    });
    return () => {
      cancelled = true;
    };
  }, [attachment, message, src]);

  const download = () => {
    if (!previewSrc) return;
    downloadLocal(previewSrc, attachment.filename);
  };

  const usable = previewSrc ? { ...attachment, dataURL: previewSrc } : attachment;

  const forward = () => {
    actions().beginCompose({
      attachments: [usable],
      subject: attachment.filename ? `Fwd: ${attachment.filename}` : "",
    });
    close(true);
  };

  const attachToThread = () => {
    if (!threadID) return;
    actions().addDraftAttachment(threadID, usable);
    close(true);
  };

  const activateChip = (item: HTMLElement | null) => {
    if (!item) return;
    item.focus({ preventScroll: true });
    setSelectedKey(item.dataset.attachKey ?? null);
  };

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.tagName === "IFRAME" || target?.closest("iframe")) return;

    const chips = attachActionChips(dialogRef.current);
    const activeChip = target ? chips.indexOf(target) : -1;

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "j" ||
      event.key === "J" ||
      event.key === "k" ||
      event.key === "K" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      if (!chips.length) return;
      event.preventDefault();
      event.stopPropagation();
      const key = event.key === "j" || event.key === "J" ? "ArrowDown" : event.key === "k" || event.key === "K" ? "ArrowUp" : event.key;
      activateChip(chips[stepPersonItem(chips.length, activeChip, key)] ?? null);
    }
  };

  const chipClass = (key: string) =>
    ["attach-preview-chip", selectedKey === key ? "is-selected" : ""].filter(Boolean).join(" ");

  const meta = attachmentMetaLine(attachment);
  const missingLabel =
    status === "loading"
      ? "Loading from Gmail…"
      : isGmailRemoteAttachment(attachment)
        ? "Couldn’t load from Gmail"
        : "Not available locally";
  const missingTone =
    status === "loading"
      ? "loading"
      : status === "error" && isGmailRemoteAttachment(attachment)
        ? "error"
        : "default";

  let body: ReactNode;
  if (image && previewSrc) {
    body = <img className="attach-preview-img" src={previewSrc} alt={attachment.filename} />;
  } else if (pdf && previewSrc) {
    body = <iframe className="attach-preview-pdf" title={attachment.filename} src={previewSrc} />;
  } else if (status === "loading") {
    body = (
      <EmptyState
        compact
        icon="paperclip"
        tone="loading"
        title="Loading preview"
        detail="Fetching this file from Gmail…"
      />
    );
  } else if (!previewSrc) {
    body = (
      <EmptyState
        compact
        icon="paperclip"
        tone={missingTone}
        title={missingLabel}
        detail={
          isGmailRemoteAttachment(attachment)
            ? "Check the connection and try again."
            : "This file isn’t stored on this Mac yet."
        }
      />
    );
  } else {
    body = (
      <EmptyState
        compact
        icon="paperclip"
        kicker={attachmentTypeLabel(attachment)}
        title="No inline preview"
        detail={meta || typeLabel(attachment, previewSrc)}
      />
    );
  }

  return createPortal(
    <div className="attach-preview-overlay" role="presentation" onClick={() => close(true)}>
      <div
        ref={dialogRef}
        className="attach-preview-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attach-preview-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <header className="attach-preview-header">
          <div className="attach-preview-heading">
            <span className="attach-preview-kicker">Attachment</span>
            <strong id="attach-preview-title" title={attachment.filename}>
              {attachment.filename}
            </strong>
            {meta ? <span className="attach-preview-meta">{meta}</span> : null}
          </div>
          <button
            className={chipClass("close")}
            type="button"
            data-attach-item=""
            data-attach-key="close"
            onClick={() => close(true)}
            onFocus={() => setSelectedKey("close")}
            onPointerEnter={() => setSelectedKey("close")}
          >
            Close
            <ShortcutKeys binding={ESCAPE_BINDING} />
          </button>
        </header>
        <div className="attach-preview-body">{body}</div>
        <footer className="attach-preview-footer">
          <div className="attach-preview-actions">
            <button
              className={chipClass("download")}
              type="button"
              data-attach-item=""
              data-attach-key="download"
              disabled={!canDownload}
              title={canDownload ? "Download" : missingLabel}
              onClick={download}
              onFocus={() => canDownload && setSelectedKey("download")}
              onPointerEnter={() => canDownload && setSelectedKey("download")}
            >
              Download
            </button>
            <button
              className={chipClass("forward")}
              type="button"
              data-attach-item=""
              data-attach-key="forward"
              onClick={forward}
              onFocus={() => setSelectedKey("forward")}
              onPointerEnter={() => setSelectedKey("forward")}
            >
              Forward
            </button>
            <button
              className={chipClass("attach")}
              type="button"
              data-attach-item=""
              data-attach-key="attach"
              disabled={!threadID}
              title={threadID ? "Attach to this thread’s reply" : "No thread"}
              onClick={attachToThread}
              onFocus={() => threadID && setSelectedKey("attach")}
              onPointerEnter={() => threadID && setSelectedKey("attach")}
            >
              Attach to this thread
            </button>
          </div>
          <p className="attach-preview-hints">
            <span>
              <ShortcutKeys binding={LEFT_BINDING} />
              <ShortcutKeys binding={RIGHT_BINDING} />
              <ShortcutKeys binding={TAB_BINDING} />
              move
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              open
            </span>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              close
            </span>
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
