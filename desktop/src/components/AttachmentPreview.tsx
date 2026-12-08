import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { stepPersonItem } from "../personPopoverNav";
import { eventMatchesShortcut, matchesAnyShortcut } from "../shortcuts";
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
import {
  backdropClickCloses,
  cleanCopiedPdfText,
  decodeTextPreview,
  isTextPreviewable,
  selectDocumentText,
  textLayerScale,
  type TextPreview,
} from "../previewText";
import {
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  anchorAt,
  PINCH_GESTURE_GAP_MS,
  anchorScrollDelta,
  clampZoom,
  isSameAnchorPoint,
  pinchZoom,
  type ZoomAnchor,
} from "../previewZoom";
import { restoreContextMenuFocus } from "./ContextMenu";
import { lazyView } from "./lazyView";
import { isSheetAttachment } from "../sheet/detect";
import { EmptyState } from "./EmptyState";

/** Spreadsheet viewer (CSV/TSV/Excel). Its own chunk, loaded only when a spreadsheet opens. */
const SheetPreview = lazyView(() => import("./SheetPreview"), "SheetPreview");

/** The attachment viewer modal. Loaded on first open, so it stays out of the startup chunk. */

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


type TextLayerModule = typeof import("../pdfTextLayer");
let textLayerModule: Promise<TextLayerModule> | null = null;
let textLayerLoaded: TextLayerModule | null = null;
/** The text-layer code loads the first time a PDF page comes into view, not with the viewer. */
function loadTextLayer(): Promise<TextLayerModule> {
  textLayerModule ??= import("../pdfTextLayer").then(
    (mod) => (textLayerLoaded = mod),
    (error: unknown) => {
      textLayerModule = null;
      throw error;
    },
  );
  return textLayerModule;
}

function copyText(selected: string): string {
  return textLayerLoaded ? textLayerLoaded.pdfClipboardText(selected) : cleanCopiedPdfText(selected);
}

/** Pages this far outside the scroll view already get their text, so it is there by the time they scroll in. */
const TEXT_LAYER_MARGIN = "600px 0px";

/**
 * One PDF page: the drawn image with pdf.js's selectable text layer on top. The text layer is built
 * the first time the page comes near the view. Both live inside the viewer's CSS zoom, so they
 * scale together and stay aligned at every zoom level.
 */
function PdfPageView({
  page,
  number,
  src,
  scrollRoot,
  register,
  onImageLoad,
}: {
  page: PdfPageImage;
  number: number;
  src: string;
  scrollRoot: HTMLElement | null;
  register: (number: number, ensure: (() => Promise<void>) | null) => void;
  onImageLoad: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef<Promise<void> | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  // CSS px per PDF point, from the page's laid-out width. Measured in layout pixels, which CSS zoom
  // doesn't change, so zooming never re-runs this. Only a resize of the viewer does.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const apply = () => {
      wrap.style.setProperty("--total-scale-factor", String(textLayerScale(wrap.offsetWidth, page.pointWidth)));
    };
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(apply);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [page.pointWidth]);

  useEffect(() => {
    const ensure = () => {
      if (startedRef.current) return startedRef.current;
      const layer = layerRef.current;
      if (!layer) return Promise.resolve();
      const started = loadTextLayer().then((mod) => {
        const handle = mod.renderPdfTextLayer(src, number, layer);
        cancelRef.current = handle.cancel;
        return handle.done;
      });
      startedRef.current = started.catch(() => {
        // A page whose text can't be read (or a scanned page) just stays an image.
        startedRef.current = null;
      });
      return startedRef.current;
    };
    register(number, ensure);
    const wrap = wrapRef.current;
    let observer: IntersectionObserver | null = null;
    if (wrap && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer?.disconnect();
          void ensure();
        },
        { root: scrollRoot, rootMargin: TEXT_LAYER_MARGIN },
      );
      observer.observe(wrap);
    } else {
      void ensure();
    }
    return () => {
      observer?.disconnect();
      register(number, null);
      cancelRef.current?.();
      cancelRef.current = null;
      startedRef.current = null;
    };
  }, [src, number, scrollRoot, register]);

  return (
    <div
      ref={wrapRef}
      className="attach-pdf-page"
      data-page-number={number}
      style={{ width: page.width, aspectRatio: `${page.width} / ${page.height}` }}
    >
      <img
        className="attach-preview-img"
        src={page.src}
        width={page.width}
        height={page.height}
        alt=""
        draggable={false}
        onLoad={onImageLoad}
      />
      <div ref={layerRef} className="textLayer" />
    </div>
  );
}

export function AttachmentPreview({
  attachment,
  message,
  src,
  returnFocus,
  onClose,
  onGoToMessage,
}: {
  attachment: Attachment;
  message?: Message;
  src: string | null;
  /** Opener that receives focus and the presence ring after Escape or keyboard Close. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  /** Opened from search. The third action jumps to the message instead of attaching to whatever thread is open. */
  onGoToMessage?: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomTargetRef = useRef(1);
  const renderedZoomRef = useRef(1);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const pinchGestureRef = useRef<{ anchor: ZoomAnchor; at: number } | null>(null);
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
  const sheet = Boolean(previewSrc) && isSheetAttachment(attachment.filename, attachment.mimeType ?? mimeFromSrc(previewSrc));
  const textFile = Boolean(previewSrc) && !pdf && !image && !sheet && isTextPreviewable(attachment.filename, mimeFromSrc(previewSrc));
  const [textPreview, setTextPreview] = useState<TextPreview | null>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);
  const textEnsurers = useRef(new Map<number, () => Promise<void>>());
  const registerTextLayer = useRef((number: number, ensure: (() => Promise<void>) | null) => {
    if (ensure) textEnsurers.current.set(number, ensure);
    else textEnsurers.current.delete(number);
  }).current;
  const pagesRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLPreElement>(null);
  const downOnBackdropRef = useRef(false);
  const canZoom = image || (pdf && pdfPages.length > 0);
  const canDownload = Boolean(previewSrc);

  useEffect(() => {
    zoomAnchorRef.current = null;
    pinchGestureRef.current = null;
    zoomTargetRef.current = 1;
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

  // Zoom stays anchored to a point on screen: the cursor for pinch, the view's center for the
  // buttons and shortcuts. The anchor and the target zoom live in refs so a burst of pinch
  // events between renders all measure against what is actually on screen.

  const zoomTo = (next: number, clientX?: number, clientY?: number, gesture?: number) => {
    const body = bodyRef.current;
    const stage = stageRef.current;
    const target = clampZoom(next);
    if (body && stage && target !== zoomTargetRef.current) {
      const view = body.getBoundingClientRect();
      const x = clientX ?? view.left + view.width / 2;
      const y = clientY ?? view.top + view.height / 2;
      // During one continuous pinch keep the same content point, so sub-pixel scroll
      // rounding can't make it creep across many frames.
      const held = gesture === undefined ? null : pinchGestureRef.current;
      zoomAnchorRef.current =
        held && gesture !== undefined && gesture - held.at < PINCH_GESTURE_GAP_MS && isSameAnchorPoint(held.anchor, x, y)
          ? held.anchor
          : anchorAt(x, y, stage.getBoundingClientRect(), renderedZoomRef.current);
      pinchGestureRef.current = gesture === undefined ? null : { anchor: zoomAnchorRef.current, at: gesture };
    }
    zoomTargetRef.current = target;
    setZoom(target);
  };
  const zoomBy = (factor: number) => zoomTo(zoomTargetRef.current * factor);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    renderedZoomRef.current = zoom;
    zoomTargetRef.current = zoom;
    const body = bodyRef.current;
    const stage = stageRef.current;
    if (!anchor || !body || !stage) return;
    const { dx, dy } = anchorScrollDelta(anchor, stage.getBoundingClientRect(), zoom);
    if (dx) body.scrollLeft += dx;
    if (dy) body.scrollTop += dy;
  }, [zoom]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !canZoom) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoomTo(
        pinchZoom(zoomTargetRef.current, event.deltaY, event.deltaMode),
        event.clientX,
        event.clientY,
        event.timeStamp,
      );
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
    setTextPreview(textFile && previewSrc ? decodeTextPreview(previewSrc) : null);
  }, [textFile, previewSrc]);

  // The text layer keeps the PDF open while the viewer shows it. Let it go when the viewer closes.
  useEffect(() => {
    if (!pdf || !previewSrc) return;
    return () => textLayerLoaded?.closePdfTextDocument(previewSrc);
  }, [pdf, previewSrc]);

  // pdf.js marks a text layer while a drag-select is in progress (it keeps the selection from
  // jumping to the page top). Clear the mark when the button comes up.
  useEffect(() => {
    if (!pdf) return;
    const clear = () => {
      pagesRef.current?.querySelectorAll(".textLayer.selecting").forEach((el) => el.classList.remove("selecting"));
    };
    document.addEventListener("pointerup", clear);
    window.addEventListener("blur", clear);
    return () => {
      document.removeEventListener("pointerup", clear);
      window.removeEventListener("blur", clear);
    };
  }, [pdf]);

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

    // ⌘A (the "Select thread" key) selects the open document's text, never the whole app behind the modal.
    if (eventMatchesShortcut(event.nativeEvent, "selectThread") && !(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA"))) {
      event.preventDefault();
      event.stopPropagation();
      const pages = pagesRef.current;
      if (pages) {
        selectDocumentText(pages);
        // Pages further down build their text on demand. Build the rest, then select again.
        void Promise.all(Array.from(textEnsurers.current.values(), (ensure) => ensure())).then(() => {
          if (pagesRef.current === pages) selectDocumentText(pages);
        });
      } else if (textRef.current) {
        selectDocumentText(textRef.current);
      }
      return;
    }

    if (canZoom && matchesAnyShortcut(event, "previewZoomIn", "previewZoomInAlt")) {
      event.preventDefault();
      zoomBy(ZOOM_STEP);
      return;
    }
    if (canZoom && matchesAnyShortcut(event, "previewZoomOut", "previewZoomOutAlt")) {
      event.preventDefault();
      zoomBy(1 / ZOOM_STEP);
      return;
    }
    if (canZoom && matchesAnyShortcut(event, "previewZoomReset")) {
      event.preventDefault();
      zoomTo(1);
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
  } else if (pdf && pdfPages.length && previewSrc) {
    body = (
      <div
        className="attach-preview-pages"
        ref={pagesRef}
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          (event.target as Element).closest?.(".textLayer")?.classList.add("selecting");
        }}
        onCopy={(event) => {
          const selection = document.getSelection();
          const pages = pagesRef.current;
          if (!selection || selection.isCollapsed || !pages || !pages.contains(selection.anchorNode)) return;
          event.preventDefault();
          event.stopPropagation();
          event.clipboardData.setData("text/plain", copyText(selection.toString()));
        }}
      >
        {pdfPages.map((page, index) => (
          <PdfPageView
            key={`${previewSrc.length}:${index}`}
            page={page}
            number={index + 1}
            src={previewSrc}
            scrollRoot={scrollRoot}
            register={registerTextLayer}
            onImageLoad={() => setFitTick((tick) => tick + 1)}
          />
        ))}
      </div>
    );
  } else if (sheet && previewSrc) {
    body = <SheetPreview src={previewSrc} filename={attachment.filename} mime={attachment.mimeType ?? mimeFromSrc(previewSrc)} />;
  } else if (textFile && textPreview) {
    body = (
      <div className="attach-preview-text-wrap">
        <pre className="attach-preview-text" ref={textRef} tabIndex={-1}>
          {textPreview.text}
        </pre>
        {textPreview.truncated ? (
          <p className="attach-preview-text-more">Showing the start of this file. Download it to see the rest.</p>
        ) : null}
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
    <div
      className="attach-preview-overlay"
      role="presentation"
      onMouseDown={(event) => {
        downOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const closes = backdropClickCloses(downOnBackdropRef.current, event.target === event.currentTarget);
        downOnBackdropRef.current = false;
        if (closes) close(true);
      }}
    >
      <div
        ref={dialogRef}
        className={sheet ? "attach-preview-card file-preview-card has-sheet" : "attach-preview-card file-preview-card"}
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
          className={["attach-preview-body", frame ? "is-locked" : "", textFile && textPreview ? "has-text" : "", sheet ? "has-sheet" : ""].filter(Boolean).join(" ")}
          ref={(el) => {
            bodyRef.current = el;
            setScrollRoot(el);
          }}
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
                onClick={() => zoomBy(1 / ZOOM_STEP)}
              >
                −
              </button>
              <button
                className="attach-zoom-readout"
                type="button"
                aria-label="Reset zoom"
                onClick={() => zoomTo(1)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="ghost-chip attach-zoom-btn"
                type="button"
                aria-label="Zoom in"
                disabled={zoom >= ZOOM_MAX}
                onClick={() => zoomBy(ZOOM_STEP)}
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
            {onGoToMessage ? (
            <button
              className={actionClass("attach")}
              type="button"
              data-attach-item=""
              data-attach-key="attach"
              title="Open the conversation at this message"
              onClick={onGoToMessage}
              onFocus={() => setSelectedKey("attach")}
              onPointerEnter={() => setSelectedKey("attach")}
            >
              Go to message
            </button>
            ) : (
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
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
