import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { stepPersonItem } from "../personPopoverNav";
import { matchesAnyShortcut } from "../shortcuts";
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
import { pdfPageImages, type PdfPageImage } from "../pdfPreview";
import { restoreContextMenuFocus } from "./ContextMenu";
import { EmptyState } from "./EmptyState";

/** The attachment viewer modal. Loaded on first open, so it stays out of the startup chunk. */

function attachActionChips(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-attach-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 4;

function clampZoom(value: number) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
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
  const bodyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [fitTick, setFitTick] = useState(0);
  const [frame, setFrame] = useState<{ viewW: number; viewH: number; itemW: number } | null>(null);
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
  const [pdfPages, setPdfPages] = useState<PdfPageImage[]>([]);
  const [pdfFailed, setPdfFailed] = useState(false);
  const image = Boolean(previewSrc) && (attachment.kind === "image" || Boolean(mimeFromSrc(previewSrc)?.startsWith("image/")));
  const canZoom = image || (pdf && pdfPages.length > 0);
  const canDownload = Boolean(previewSrc);

  useEffect(() => {
    setZoom(1);
    setFrame(null);
  }, [attachment.id]);

  useLayoutEffect(() => {
    if (!canZoom) return;
    const body = bodyRef.current;
    const stage = stageRef.current;
    if (!body || !stage) return;
    const prevZoom = stage.style.zoom;
    const prevStageW = stage.style.width;
    const prevW = body.style.width;
    const prevH = body.style.height;
    stage.style.zoom = "1";
    stage.style.width = "";
    body.style.width = "";
    body.style.height = "";
    const viewW = body.offsetWidth;
    const viewH = body.offsetHeight;
    const itemW = stage.offsetWidth;
    stage.style.zoom = prevZoom;
    stage.style.width = prevStageW;
    body.style.width = prevW;
    body.style.height = prevH;
    if (viewW < 8 || viewH < 8 || itemW < 8) return;
    setFrame((current) =>
      current && current.viewW === viewW && current.viewH === viewH && current.itemW === itemW
        ? current
        : { viewW, viewH, itemW },
    );
  }, [canZoom, pdfPages, previewSrc, attachment.id, fitTick]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !canZoom) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
      setZoom((current) => clampZoom(current * factor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [canZoom]);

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
    if (!pdf || !previewSrc) {
      setPdfPages([]);
      setPdfFailed(false);
      return;
    }
    let cancelled = false;
    setPdfFailed(false);
    void pdfPageImages(previewSrc).then(
      (images) => {
        if (!cancelled) setPdfPages(images);
      },
      () => {
        if (!cancelled) setPdfFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [pdf, previewSrc]);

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

    if (canZoom && matchesAnyShortcut(event, "previewZoomIn", "previewZoomInAlt")) {
      event.preventDefault();
      setZoom((current) => clampZoom(current * 1.25));
      return;
    }
    if (canZoom && matchesAnyShortcut(event, "previewZoomOut", "previewZoomOutAlt")) {
      event.preventDefault();
      setZoom((current) => clampZoom(current / 1.25));
      return;
    }
    if (canZoom && matchesAnyShortcut(event, "previewZoomReset")) {
      event.preventDefault();
      setZoom(1);
      return;
    }

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      if (!chips.length) return;
      event.preventDefault();
      event.stopPropagation();
      activateChip(chips[stepPersonItem(chips.length, activeChip, event.key)] ?? null);
    }
  };

  const chipClass = (key: string) =>
    ["attach-preview-chip", selectedKey === key ? "is-selected" : ""].filter(Boolean).join(" ");

  const actionClass = (key: string) =>
    ["ghost-chip", selectedKey === key ? "is-selected" : ""].filter(Boolean).join(" ");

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
    body = (
      <img
        className="attach-preview-img"
        src={previewSrc}
        alt={attachment.filename}
        onLoad={() => setFitTick((tick) => tick + 1)}
      />
    );
  } else if (pdf && pdfPages.length) {
    body = (
      <div className="attach-preview-pages">
        {pdfPages.map((page, index) => (
          <img
            key={index}
            className="attach-preview-img"
            src={page.src}
            width={page.width}
            height={page.height}
            style={{ width: page.width, maxWidth: "100%", height: "auto" }}
            alt=""
            onLoad={() => setFitTick((tick) => tick + 1)}
          />
        ))}
      </div>
    );
  } else if (pdf && previewSrc && !pdfFailed) {
    body = (
      <EmptyState
        compact
        icon="paperclip"
        tone="loading"
        title="Loading preview"
        detail="Preparing this page…"
      />
    );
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
        className="attach-preview-card file-preview-card"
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
            className={`${chipClass("close")} attach-preview-close`}
            type="button"
            data-attach-item=""
            data-attach-key="close"
            aria-label="Close"
            onClick={() => close(true)}
            onFocus={() => setSelectedKey("close")}
            onPointerEnter={() => setSelectedKey("close")}
          >
            ×
          </button>
        </header>
        <div
          className={["attach-preview-body", frame ? "is-locked" : ""].filter(Boolean).join(" ")}
          ref={bodyRef}
          style={
            frame
              ? { width: frame.viewW, height: frame.viewH, boxSizing: "border-box" }
              : undefined
          }
        >
          <div
            className="attach-preview-zoom"
            ref={stageRef}
            style={{
              zoom,
              width: frame ? frame.itemW : undefined,
              margin: zoom < 1 ? "auto" : undefined,
            }}
          >
            {body}
          </div>
        </div>
        <footer className="attach-preview-footer">
          {canZoom ? (
            <div className="attach-zoom" aria-label="Zoom">
              <button
                className="ghost-chip attach-zoom-btn"
                type="button"
                aria-label="Zoom out"
                disabled={zoom <= ZOOM_MIN}
                onClick={() => setZoom((current) => clampZoom(current / 1.25))}
              >
                −
              </button>
              <button
                className="attach-zoom-readout"
                type="button"
                aria-label="Reset zoom"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="ghost-chip attach-zoom-btn"
                type="button"
                aria-label="Zoom in"
                disabled={zoom >= ZOOM_MAX}
                onClick={() => setZoom((current) => clampZoom(current * 1.25))}
              >
                +
              </button>
            </div>
          ) : (
            <span />
          )}
          <div className="attach-preview-actions">
            <button
              className={actionClass("download")}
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
              className={actionClass("forward")}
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
              className={actionClass("attach")}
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
        </footer>
      </div>
    </div>,
    document.body,
  );
}
