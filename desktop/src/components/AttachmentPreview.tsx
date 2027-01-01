import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Copy, Forward } from "lucide-react";
import {
  MOTION,
  ghostKeyframes,
  resizeKeyframes,
  isRectVisible,
  pagerState,
  stepPager,
  viewerArrowAction,
  type Rect,
} from "../inlineImages";
import { animateOnce } from "../inlineMotion";
import { stepPersonItem } from "../personPopoverNav";
import { eventMatchesShortcut, matchesAnyShortcut } from "../shortcuts";
import { actions } from "../store";
import { DownloadMorphButton, useDownloadMorph } from "./DownloadMorph";
import { desktopAPI } from "../desktopApi";
import { saveAttachmentToDrive } from "../attachmentFileActions";
import driveLogo from "../smartCards/logos/drive.svg";
import { DriveFolderPickDialog } from "./DriveFolderBrowser";
import { saveDownloadedFile } from "../downloadSave";
import { attachPreview, attachPreviewFocusKey } from "../uiPreview";
import type { Attachment, Message } from "../types";
import {
  attachmentMetaLine,
  attachmentTypeLabel,
  fetchRemoteAttachment,
  isRemoteAttachment,
  remoteAttachmentSource,
  mimeFromSrc,
} from "./AttachmentViews";
import type { PdfPageImage } from "../pdfPreview";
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
import { thumbKind } from "../attachmentThumb";
import { isSheetAttachment } from "../sheet/detect";
import { isDocxAttachment } from "../docx/detect";
import { clearFind, pageHits, paintFind, type PageHit } from "../attachmentFind";
import { EmptyState, PreviewLoading } from "./EmptyState";
import { AttachmentFindBar } from "./AttachmentFindBar";
import {
  PreviewDockContext,
  previewMouseDownFocuses,
  previewOwnsKey,
  previewTrapsTab,
  shouldRestorePreviewFocus,
} from "../previewDock";
import { isAudioAttachment, playableAudioSrc, toggleAudioPlayback } from "../audioAttachment";
import { isVideoAttachment } from "../videoAttachment";
import { AudioPreviewPlayer } from "./AudioPreviewPlayer";
import { VideoPlayer } from "./VideoPlayer";

/** Spreadsheet viewer (CSV/TSV/Excel). Its own chunk, loaded only when a spreadsheet opens. */
const SheetPreview = lazyView(() => import("./SheetPreview"), "SheetPreview");

/** Word viewer (.docx). Its own chunk, loaded only when a document opens. */
const DocxPreview = lazyView(() => import("./DocxPreview"), "DocxPreview");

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
  const find = Array.from(root.querySelectorAll<HTMLElement>(".attach-find input, .attach-find button")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
  const chips = attachActionChips(root);
  const extras = Array.from(root.querySelectorAll<HTMLElement>(".attach-preview-body iframe, .attach-preview-body a")).filter(
    (el) => !chips.includes(el),
  );
  return [...find, ...chips, ...extras];
}
/** Inline-image mode: the viewer opened from a picture in a message body instead of an attachment chip. */
export type InlinePreviewMode = {
  title: string;
  meta: string;
  /** Position of this picture among the message's openable pictures. */
  index: number;
  count: number;
  onPage: (index: number) => void;
  /** The inline picture (its wrapper) at a position, for the morph and the fly-back. */
  source: (index: number) => HTMLElement | null;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** The part of the window a source picture can be seen in: the viewport cut by every scrolling ancestor. */
function visibleArea(el: Element): Rect {
  let left = 0;
  let top = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;
  for (let node = el.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
    const r = node.getBoundingClientRect();
    left = Math.max(left, r.left);
    top = Math.max(top, r.top);
    right = Math.min(right, r.right);
    bottom = Math.min(bottom, r.bottom);
  }
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** fill "both" while it runs, cancelled once it finishes, so no finished fill keeps holding styles. */
const animate = animateOnce;

/** A picture laid over the viewer at `rect`, outside the card so the morph isn't clipped by it. */
function makeGhost(host: HTMLElement, src: string, rect: Rect): HTMLImageElement {
  const ghost = document.createElement("img");
  ghost.className = "inline-zoom-ghost";
  ghost.alt = "";
  ghost.src = src;
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  host.appendChild(ghost);
  return ghost;
}

/** Bytes of a data: URI, decoded here: the page's CSP keeps fetch() off data: URLs. */
function dataUriBlob(src: string): Blob | null {
  const comma = src.indexOf(",");
  if (!src.startsWith("data:") || comma < 0) return null;
  const header = src.slice(5, comma);
  const mime = header.split(";")[0] || "application/octet-stream";
  const payload = src.slice(comma + 1);
  if (!/;base64$/i.test(header)) return new Blob([decodeURIComponent(payload)], { type: mime });
  const binary = atob(payload.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Re-draw a picture as PNG. Remote pictures without CORS taint the canvas and reject. */
function pngFromImage(src: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext("2d")?.drawImage(img, 0, 0);
        canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("encode"))), "image/png");
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = () => reject(new Error("load"));
    img.src = src;
  });
}

async function imagePng(src: string): Promise<Blob> {
  const direct = dataUriBlob(src);
  if (direct?.type === "image/png") return direct;
  return pngFromImage(src);
}

async function copyImageToClipboard(src: string): Promise<void> {
  const png = await imagePng(src);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/** Download a picture. data: and blob: save as they are; anything else is re-drawn locally, or opens in the browser. */
async function downloadImage(src: string, filename: string): Promise<string | null> {
  if (src.startsWith("data:") || src.startsWith("blob:")) {
    return saveDownloadedFile(src, filename);
  }
  try {
    const url = URL.createObjectURL(await pngFromImage(src));
    const saved = await saveDownloadedFile(url, filename.replace(/\.[a-z0-9]+$/i, "") + ".png");
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return saved;
  } catch {
    if (/^https?:/i.test(src)) window.open(src, "_blank", "noopener,noreferrer");
    return null;
  }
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
  onTextReady,
}: {
  page: PdfPageImage;
  number: number;
  src: string;
  scrollRoot: HTMLElement | null;
  register: (number: number, ensure: (() => Promise<void>) | null) => void;
  onImageLoad: () => void;
  onTextReady?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef<Promise<void> | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const onTextReadyRef = useRef(onTextReady);
  onTextReadyRef.current = onTextReady;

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
        return handle.done.then(() => onTextReadyRef.current?.());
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
  inline,
  videoHandoff,
}: {
  attachment: Attachment;
  message?: Message;
  src: string | null;
  /** Opener that receives focus and the presence ring after Escape or keyboard Close. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  /** Opened from search. The third action jumps to the message instead of attaching to whatever thread is open. */
  onGoToMessage?: () => void;
  /** Opened from a picture in a message body. Swaps the header copy and footer, and adds the morph and pager. */
  inline?: InlinePreviewMode;
  /** Live tile player. The preview hosts that same player so playback continues through the morph. */
  videoHandoff?: {
    bindHost: (host: HTMLElement | null) => void;
    bindCard: (card: HTMLElement | null) => void;
    lift: () => Promise<void>;
    land: () => Promise<void>;
  };
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const videoHostRef = useRef<HTMLDivElement>(null);
  const videoHandoffRef = useRef(videoHandoff ?? null);
  videoHandoffRef.current = videoHandoff ?? null;
  const overlayRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const inlineRef = useRef(inline ?? null);
  inlineRef.current = inline ?? null;
  const motionRef = useRef<"opening" | "open" | "closing">(inline ? "opening" : "open");
  // Docked in a thread pane: a full-window modal like the plugin modals,
  // with the composer raised above the scrim so drafting continues while
  // the attachment stays open. No provider, no dock.
  const dock = useContext(PreviewDockContext);
  const docked = Boolean(dock?.container);
  const dockedRef = useRef(docked);
  dockedRef.current = docked;
  const dockSetOpen = dock?.setOpen;
  useEffect(() => {
    if (!docked || !dockSetOpen) return;
    dockSetOpen(true);
    return () => dockSetOpen(false);
  }, [docked, dockSetOpen]);

  // Docked open: the card morphs up like the old modal — scale and rise into
  // place over the scrim. The composer above the scrim does not move
  // (is-preview-open only raises its z-index; see index.css).
  // Inline pictures keep their own morph.
  useLayoutEffect(() => {
    if (!docked || inline || videoHandoffRef.current) return;
    const card = dialogRef.current;
    if (!card) return;
    void animate(
      card,
      [
        { opacity: 0, transform: "translateY(14px) scale(0.96)" },
        { opacity: 1, transform: "none" },
      ],
      {
        duration: prefersReducedMotion() ? MOTION.reducedOpenMs : MOTION.openMs,
        easing: MOTION.ease,
      },
    );
  }, [docked, inline]);
  const hiddenSourceRef = useRef<HTMLElement | null>(null);
  const pageFromRef = useRef<{ dir: number; ghost: HTMLImageElement | null; size: { width: number; height: number } | null } | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const downloadMorph = useDownloadMorph();
  const driveReady = Boolean(desktopAPI()?.driveUpload);
  const [driveOpen, setDriveOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomTargetRef = useRef(1);
  const renderedZoomRef = useRef(1);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const pinchGestureRef = useRef<{ anchor: ZoomAnchor; at: number } | null>(null);
  const [fitTick, setFitTick] = useState(0);
  const [heldFrame, setHeldFrame] = useState<{ viewW: number; viewH: number; itemW: number } | null>(null);
  const [frame, setFrame] = useState<{ viewW: number; viewH: number; itemW: number } | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const restoreRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(returnFocus ?? null);
  returnFocusRef.current = returnFocus ?? null;
  const previewSeed = useRef(attachPreview()).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [loadedSrc, setLoadedSrc] = useState<string | null>(src);
  const [status, setStatus] = useState<"ready" | "loading" | "error">(src ? "ready" : "loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const previewSrc = loadedSrc ?? src;
  const pdf = Boolean(previewSrc) && isPdfAttachment(attachment, previewSrc);
  const [pdfPages, setPdfPages] = useState<PdfPageImage[]>([]);
  const [pdfFailed, setPdfFailed] = useState(false);
  const image = Boolean(previewSrc) && (thumbKind(attachment) === "image" || Boolean(mimeFromSrc(previewSrc)?.startsWith("image/") && mimeFromSrc(previewSrc) !== "image/svg+xml"));
  const sheet = Boolean(previewSrc) && isSheetAttachment(attachment.filename, attachment.mimeType ?? mimeFromSrc(previewSrc));
  const docx = Boolean(previewSrc) && !pdf && !image && !sheet && isDocxAttachment(attachment.filename, attachment.mimeType ?? mimeFromSrc(previewSrc));
  const textFile = Boolean(previewSrc) && !pdf && !image && !sheet && !docx && isTextPreviewable(attachment.filename, mimeFromSrc(previewSrc));
  const audio = Boolean(previewSrc) && !inline && isAudioAttachment(attachment);
  const video = Boolean(previewSrc) && !inline && isVideoAttachment(attachment);
  const canFind = !inline && (pdf || docx || textFile);
  const [textPreview, setTextPreview] = useState<TextPreview | null>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);
  const textEnsurers = useRef(new Map<number, () => Promise<void>>());
  const registerTextLayer = useRef((number: number, ensure: (() => Promise<void>) | null) => {
    if (ensure) textEnsurers.current.set(number, ensure);
    else textEnsurers.current.delete(number);
  }).current;
  const pagesRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLPreElement>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [findTotal, setFindTotal] = useState(0);
  const [textEpoch, setTextEpoch] = useState(0);
  const [docxEpoch, setDocxEpoch] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const findOpenRef = useRef(false);
  findOpenRef.current = findOpen;
  const findTotalRef = useRef(0);
  findTotalRef.current = findTotal;
  const canFindRef = useRef(canFind);
  canFindRef.current = canFind;
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const stepFindRef = useRef<(delta: number) => void>(() => {});
  stepFindRef.current = (delta) => {
    setFindIndex((current) => {
      const total = findTotalRef.current;
      if (!total) return 0;
      return (current + delta + total) % total;
    });
  };
  const closeFindRef = useRef(() => {});
  closeFindRef.current = () => {
    setFindOpen(false);
    setFindQuery("");
    setFindIndex(0);
    setFindTotal(0);
    const roots = [pagesRef.current, textRef.current, bodyRef.current?.querySelector<HTMLElement>(".docx-preview")];
    for (const root of roots) if (root) clearFind(root);
    dialogRef.current?.focus({ preventScroll: true });
  };
  const downOnBackdropRef = useRef(false);
  const canZoom = image || (pdf && pdfPages.length > 0);
  const canDownload = Boolean(previewSrc);

  const wantScrollRef = useRef(false);
  const findTokenRef = useRef("");
  const findToken = `${findOpen}\0${findQuery}\0${findIndex}`;
  if (findTokenRef.current !== findToken) {
    findTokenRef.current = findToken;
    wantScrollRef.current = true;
  }

  useEffect(() => {
    zoomAnchorRef.current = null;
    pinchGestureRef.current = null;
    zoomTargetRef.current = 1;
    setZoom(1);
    setFrame(null);
    setFindOpen(false);
    setFindQuery("");
    setFindIndex(0);
    setFindTotal(0);
    setDocxEpoch(0);
    setTextEpoch(0);
  }, [attachment.id]);

  useLayoutEffect(() => {
    if (!canZoom) return;
    const body = bodyRef.current;
    const stage = stageRef.current;
    if (!body || !stage) return;
    // While the body animates to a new fit, it reads the animated size. The fit it is heading to is already set.
    if (body.classList.contains("is-resizing")) return;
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

  // Inline mode: the card starts hidden. The picture morphs from the inline rect once it has its fitted rect.
  useLayoutEffect(() => {
    if (!inlineRef.current) return;
    const card = dialogRef.current;
    const scrim = scrimRef.current;
    if (card) card.dataset.opening = "";
    if (scrim) scrim.dataset.opening = "";
    // A picture that never lays out (it failed to load) still gets a plain fade in.
    const id = window.setTimeout(() => {
      if (motionRef.current === "opening") runOpen(true);
    }, 500);
    return () => window.clearTimeout(id);
  }, []);

  const runOpen = (plain = false) => {
    const mode = inlineRef.current;
    const card = dialogRef.current;
    const scrim = scrimRef.current;
    const overlay = overlayRef.current;
    if (!mode || !card || motionRef.current !== "opening") return;
    motionRef.current = "open";
    const source = mode.source(mode.index);
    const picture = imgRef.current;
    const reveal = () => {
      delete card.dataset.opening;
      if (scrim) delete scrim.dataset.opening;
    };
    if (plain || prefersReducedMotion() || !source || !picture || !overlay) {
      hideSource(source);
      reveal();
      const duration = MOTION.reducedOpenMs;
      void animate(card, [{ opacity: 0 }, { opacity: 1 }], { duration, easing: "linear" });
      if (scrim) void animate(scrim, [{ opacity: 0 }, { opacity: 1 }], { duration, easing: "linear" });
      return;
    }
    const from = rectOf(source.querySelector("img") ?? source);
    const to = rectOf(picture);
    const ghost = makeGhost(overlay, picture.currentSrc || picture.src, to);
    picture.style.visibility = "hidden";
    hideSource(source);
    reveal();
    void Promise.all([
      animate(ghost, ghostKeyframes(from, to), { duration: MOTION.openMs, easing: MOTION.ease }),
      animate(card, [{ opacity: 0 }, { opacity: 1 }], {
        delay: MOTION.openChromeDelayMs,
        duration: MOTION.openChromeMs,
        easing: "ease-out",
      }),
      scrim ? animate(scrim, [{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.openScrimMs, easing: "ease-out" }) : null,
    ]).then(() => {
      if (motionRef.current !== "closing") picture.style.visibility = "";
      ghost.remove();
    });
  };

  /** Pager: the old picture slides out and fades while the new one slides in. The card takes the new fit. */
  const runPageIn = () => {
    const pending = pageFromRef.current;
    const mode = inlineRef.current;
    if (!pending || !mode) return;
    // Wait for the new picture: its fit isn't final until it has loaded.
    const loading = imgRef.current;
    if (loading && !loading.complete) return;
    pageFromRef.current = null;
    // The body was held at the old size while the new picture loaded. Hand it the new fit, animated.
    const body = bodyRef.current;
    const fit = frameRef.current;
    if (body && fit) {
      body.style.width = `${fit.viewW}px`;
      body.style.height = `${fit.viewH}px`;
      const frames = pending.size && !prefersReducedMotion() ? resizeKeyframes(pending.size, { width: fit.viewW, height: fit.viewH }) : null;
      if (frames) {
        body.classList.add("is-resizing");
        void animate(body, frames, { duration: MOTION.pagerResizeMs, easing: MOTION.ease }).then(() => body.classList.remove("is-resizing"));
      }
    }
    setHeldFrame(null);
    hideSource(mode.source(mode.index));
    const picture = imgRef.current;
    const { dir, ghost } = pending;
    const slide = MOTION.pagerSlidePx * dir;
    if (ghost) {
      void animate(ghost, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-slide}px)` }], {
        duration: MOTION.pagerFadeMs,
        easing: MOTION.ease,
      }).then(() => ghost.remove());
    }
    if (picture && ghost) {
      void animate(picture, [{ opacity: 0, transform: `translateX(${slide}px)` }, { opacity: 1, transform: "none" }], {
        duration: MOTION.pagerFadeMs,
        easing: MOTION.ease,
      });
    }
  };

  useEffect(() => {
    if (!inlineRef.current || !frame) return;
    // Wait a frame so a fit change from this same load has been committed and laid out.
    const id = window.requestAnimationFrame(() => {
      if (motionRef.current === "opening") runOpen();
      else if (pageFromRef.current) runPageIn();
    });
    return () => window.cancelAnimationFrame(id);
  }, [frame, fitTick]);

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

  const hideSource = (el: HTMLElement | null) => {
    const prev = hiddenSourceRef.current;
    if (prev && prev !== el) prev.style.visibility = "";
    hiddenSourceRef.current = el;
    if (el) el.style.visibility = "hidden";
  };

  const finishClose = (restore: boolean) => {
    // Inline close animations are cancelled when they finish; keep the overlay hidden until React unmounts it.
    if (inlineRef.current && overlayRef.current) overlayRef.current.style.visibility = "hidden";
    // Docked: if focus moved to the composer to draft, closing keeps it there.
    const active = document.activeElement;
    const restoreFocus = shouldRestorePreviewFocus(
      dockedRef.current,
      Boolean(active && dialogRef.current?.contains(active)),
      !active || active === document.body,
    );
    const target = restore && restoreFocus ? (returnFocusRef.current ?? restoreRef.current) : null;
    hideSource(null);
    onCloseRef.current();
    if (target) restoreContextMenuFocus(target);
  };

  /** Inline close: fly back to the picture you're on, or fade and shrink when it's off screen. */
  const closeInline = async (restore: boolean) => {
    const mode = inlineRef.current;
    const overlay = overlayRef.current;
    const card = dialogRef.current;
    const scrim = scrimRef.current;
    if (!mode || !overlay || !card) return finishClose(restore);
    motionRef.current = "closing";
    overlay.style.pointerEvents = "none";
    const reduced = prefersReducedMotion();
    const ease = MOTION.ease;
    if (reduced) {
      await Promise.all([
        animate(card, [{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.reducedCloseMs, easing: "linear" }),
        scrim ? animate(scrim, [{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.reducedCloseMs, easing: "linear" }) : null,
      ]);
      return finishClose(restore);
    }
    const source = mode.source(mode.index);
    const picture = imgRef.current;
    const sourceRect = source ? rectOf(source) : null;
    const flyBack =
      source && picture && sourceRect && zoomTargetRef.current === 1 && isRectVisible(sourceRect, visibleArea(source));
    if (flyBack && picture && sourceRect) {
      const from = rectOf(picture);
      const ghost = makeGhost(overlay, picture.currentSrc || picture.src, from);
      picture.style.visibility = "hidden";
      await Promise.all([
        animate(ghost, ghostKeyframes(from, sourceRect), { duration: MOTION.closeMs, easing: ease }),
        animate(card, [{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.closeChromeMs, easing: "ease-out" }),
        scrim ? animate(scrim, [{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.closeScrimMs, easing: "ease-out" }) : null,
      ]);
      ghost.remove();
      return finishClose(restore);
    }
    await Promise.all([
      animate(card, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `scale(${MOTION.offscreenScale})` }], {
        duration: MOTION.offscreenCloseMs,
        easing: "ease-out",
      }),
      scrim ? animate(scrim, [{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.closeScrimMs, easing: "ease-out" }) : null,
    ]);
    return finishClose(restore);
  };

  /** Docked close: the card shrinks/fades back out; the draft stays. */
  const closeVideoHandoff = async (restore: boolean) => {
    const overlay = overlayRef.current;
    const card = dialogRef.current;
    const handoff = videoHandoffRef.current;
    if (!handoff) return finishClose(restore);
    motionRef.current = "closing";
    if (overlay) overlay.style.pointerEvents = "none";
    await handoff.lift();
    const duration = prefersReducedMotion() ? MOTION.reducedCloseMs : MOTION.closeMs;
    await Promise.all([
      handoff.land(),
      overlay ? animate(overlay, [{ opacity: 1 }, { opacity: 0 }], { duration, easing: "ease-out" }) : Promise.resolve(),
    ]);
    if (card) card.style.opacity = "0";
    return finishClose(restore);
  };

  const closeDocked = async (restore: boolean) => {
    const overlay = overlayRef.current;
    const card = dialogRef.current;
    if (!overlay || !card) return finishClose(restore);
    motionRef.current = "closing";
    overlay.style.pointerEvents = "none";
    const duration = prefersReducedMotion() ? MOTION.reducedCloseMs : MOTION.closeMs;
    await Promise.all([
      animate(
        card,
        [
          { opacity: 1, transform: "none" },
          { opacity: 0, transform: "translateY(10px) scale(0.97)" },
        ],
        { duration, easing: "ease-out" },
      ),
      // Fade the scrim out with the card instead of popping it off at
      // unmount; the composer stays above it, unmoved, the whole time.
      animate(overlay, [{ opacity: 1 }, { opacity: 0 }], { duration, easing: "ease-out" }),
    ]);
    return finishClose(restore);
  };

  const close = (restore: boolean) => {
    if (inlineRef.current) {
      if (motionRef.current === "closing") return;
      void closeInline(restore);
      return;
    }
    if (videoHandoffRef.current) {
      if (motionRef.current === "closing") return;
      void closeVideoHandoff(restore);
      return;
    }
    if (dockedRef.current) {
      if (motionRef.current === "closing") return;
      void closeDocked(restore);
      return;
    }
    finishClose(restore);
  };

  // Whatever closes the viewer, the inline picture comes back.
  useEffect(() => () => {
    const hidden = hiddenSourceRef.current;
    if (hidden) hidden.style.visibility = "";
    hiddenSourceRef.current = null;
  }, []);

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === dialogRef.current || dialogRef.current?.contains(active)) return;
    restoreRef.current = active;
  }, []);

  useLayoutEffect(() => {
    const handoff = videoHandoffRef.current;
    if (!handoff) return;
    const card = dialogRef.current;
    const overlay = overlayRef.current;
    if (card) {
      card.classList.add("is-video-opening");
      handoff.bindCard(card);
    }
    handoff.bindHost(videoHostRef.current);
    if (overlay && dockedRef.current) {
      void animate(overlay, [{ opacity: 0 }, { opacity: 1 }], {
        duration: prefersReducedMotion() ? MOTION.reducedOpenMs : MOTION.openScrimMs,
        easing: "ease-out",
      });
    }
    return () => {
      handoff.bindHost(null);
      handoff.bindCard(null);
    };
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
    // pdf.js (~445KB) loads only when a PDF is actually opened, not when the
    // viewer chunk is preloaded at idle after startup.
    void import("../pdfPreview")
      .then(({ pdfPageImages }) => pdfPageImages(previewSrc))
      .then(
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

  // Highlight matches in the open file. PDFs are searched from their text (every page), then painted
  // onto the text layer once that page has been built. Layout, not passive: a render replaces the
  // document text and would otherwise wipe the marks before the browser paints.
  useLayoutEffect(() => {
    const docxRoot = bodyRef.current?.querySelector<HTMLElement>(".docx-preview[data-docx-ready]");
    const root = pdf ? pagesRef.current : docx ? docxRoot : textFile ? textRef.current : null;
    if (!findOpen || !canFind || !root) {
      if (pagesRef.current) clearFind(pagesRef.current);
      if (textRef.current) clearFind(textRef.current);
      docxRoot && clearFind(docxRoot);
      return;
    }
    let cancelled = false;
    const wantScroll = wantScrollRef.current;
    void (async () => {
      if (pdf && previewSrc) {
        let hits: PageHit[] = [];
        try {
          const mod = await loadTextLayer();
          hits = pageHits(await mod.pdfPagePlainText(previewSrc), findQuery);
        } catch {
          hits = [];
        }
        if (cancelled) return;
        setFindTotal((current) => (current === hits.length ? current : hits.length));
        const hit = hits.length ? hits[((findIndex % hits.length) + hits.length) % hits.length] : null;
        if (wantScroll && hit) {
          root.querySelector<HTMLElement>(`[data-page-number="${hit.page}"]`)?.scrollIntoView({ block: "nearest" });
          await textEnsurers.current.get(hit.page)?.();
        }
        if (cancelled) return;
        for (const layer of root.querySelectorAll<HTMLElement>(".textLayer")) {
          if (layer.dataset.textReady !== "true") continue;
          const page = Number(layer.closest<HTMLElement>("[data-page-number]")?.dataset.pageNumber);
          paintFind(layer, findQuery, hit && hit.page === page ? hit.occurrence : -1);
        }
      } else {
        const total = paintFind(root, findQuery, findIndex);
        if (cancelled) return;
        setFindTotal((current) => (current === total ? current : total));
      }
      if (!wantScroll || cancelled) return;
      root.querySelector("mark.attach-find-hit.is-current")?.scrollIntoView({ block: "center", inline: "nearest" });
      wantScrollRef.current = false;
    })();
    return () => {
      cancelled = true;
    };
  }, [findOpen, findQuery, findIndex, findTotal, canFind, pdf, docx, textFile, previewSrc, textPreview, pdfPages, textEpoch, docxEpoch]);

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
      // Docked: keys aimed outside the preview (the composer above all) behave
      // as if no preview were open. Focus switching is click-only.
      const insidePreview =
        event.target instanceof Node && Boolean(dialogRef.current?.contains(event.target));
      if (!previewOwnsKey(dockedRef.current, insidePreview)) return;
      if (event.key === "Escape") {
        if (findOpenRef.current) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeFindRef.current();
          return;
        }
        // Sheet find is closed by its own listener, which is registered later. Leave the viewer up.
        if (document.querySelector(".sheet-find")) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      const findKey = eventMatchesShortcut(event, "findInThread");
      if (findKey) {
        // Spreadsheet find lives in the sheet. stopPropagation keeps the thread finder closed, and
        // leaves a later listener on this window (the sheet) able to open its own field.
        if (sheetRef.current) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!canFindRef.current) return;
        setFindOpen(true);
        window.requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
        return;
      }
      const inFind = event.target instanceof HTMLElement && event.target === findInputRef.current;
      if (findOpenRef.current && inFind && event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        stepFindRef.current(event.shiftKey ? -1 : 1);
        return;
      }
      // Inline mode with 2+ pictures: ←/→ page wherever focus sits in the viewer. ↑/↓/Home/End keep moving chips.
      const mode = inlineRef.current;
      const arrow = mode ? viewerArrowAction(event.key, mode.count) : null;
      if ((arrow === "prev" || arrow === "next") && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        pageRef.current(arrow === "prev" ? -1 : 1);
        return;
      }
      if (event.key !== "Tab") return;
      // Docked: no trap. Tab keeps its natural order through pane and composer.
      if (!previewTrapsTab(dockedRef.current)) return;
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
    // Snapshot rebuilds churn object identity; only show loading on first load.
    setStatus((prev) => (prev === "ready" ? prev : "loading"));
    void fetchRemoteAttachment(attachment, message).then((result) => {
      if (cancelled) return;
      if (result?.dataURL) {
        setLoadedSrc(result.dataURL);
        setStatus("ready");
        return;
      }
      setLoadError(result?.error ?? null);
      setStatus("error");
    });
    return () => {
      cancelled = true;
    };
  }, [attachment.id, message?.id, src]); // ids, not object identity: sync rebuilds objects

  const download = () => {
    if (!previewSrc) return;
    const local = previewSrc.startsWith("data:") || previewSrc.startsWith("blob:");
    void downloadMorph.save(() => {
      if (!inline || local) return saveDownloadedFile(previewSrc, attachment.filename);
      return downloadImage(previewSrc, attachment.filename);
    });
  };

  const copyImage = () => {
    if (!previewSrc) return;
    void copyImageToClipboard(previewSrc).then(
      () => setCopyState("copied"),
      () => setCopyState("failed"),
    );
  };

  useEffect(() => {
    if (copyState === "idle") return;
    const id = window.setTimeout(() => setCopyState("idle"), 1600);
    return () => window.clearTimeout(id);
  }, [copyState]);

  const page = (delta: number) => {
    const mode = inlineRef.current;
    if (!mode || motionRef.current !== "open") return;
    const next = stepPager(mode.index, mode.count, delta);
    if (next === mode.index) return;
    const picture = imgRef.current;
    const overlay = overlayRef.current;
    let ghost: HTMLImageElement | null = null;
    if (picture && overlay && !prefersReducedMotion()) {
      ghost = makeGhost(overlay, picture.currentSrc || picture.src, rectOf(picture));
      ghost.classList.add("is-paging");
    }
    const fit = frameRef.current;
    const size = fit ? { width: fit.viewW, height: fit.viewH } : null;
    pageFromRef.current = { dir: Math.sign(next - mode.index), ghost, size };
    // Hold the body at this size until the next picture's fit is known, so the card never snaps.
    if (fit) setHeldFrame(fit);
    mode.onPage(next);
  };
  const pageRef = useRef(page);
  pageRef.current = page;

  // Paging to either end disables the button you pressed, and a disabled button drops focus. Keep it in the viewer.
  const inlineIndex = inline?.index;
  useEffect(() => {
    if (inlineIndex === undefined) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && dialog.contains(active) && !(active as HTMLButtonElement).disabled) return;
    if (active instanceof HTMLElement && active !== document.body && !dialog.contains(active)) return;
    const live = Array.from(dialog.querySelectorAll<HTMLButtonElement>(".inline-zoom-page")).find((button) => !button.disabled);
    (live ?? dialog).focus({ preventScroll: true });
  }, [inlineIndex]);

  const usable = previewSrc ? { ...attachment, dataURL: previewSrc } : attachment;

  const forward = () => {
    actions().beginCompose({
      attachments: [usable],
      subject: attachment.filename ? `Fwd: ${attachment.filename}` : "",
    });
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
    if (target?.closest(".attach-find, .sheet-find")) return;

    const chips = attachActionChips(dialogRef.current);
    const activeChip = target ? chips.indexOf(target) : -1;

    // Space plays/pauses audio or video, unless focus is on a control that space already activates.
    if (
      (audio || video) &&
      previewSrc &&
      event.key === " " &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !(target && (target.tagName === "BUTTON" || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "A"))
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (video) {
        const media = dialogRef.current?.querySelector("video");
        if (media) {
          if (media.paused) void media.play();
          else media.pause();
        }
        return;
      }
      void toggleAudioPlayback(attachment.id, () => Promise.resolve(playableAudioSrc(previewSrc, attachment.filename)));
      return;
    }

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
      } else {
        const doc = bodyRef.current?.querySelector<HTMLElement>(".docx-preview[data-docx-ready]") ?? textRef.current;
        if (doc) selectDocumentText(doc);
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
  const pagerInfo = inline ? pagerState(inline.index, inline.count) : null;
  const remoteSource = remoteAttachmentSource(attachment);
  const missingLabel =
    status === "loading"
      ? `Loading from ${remoteSource}…`
      : loadError
        ? loadError
        : isRemoteAttachment(attachment)
          ? `Couldn’t load from ${remoteSource}`
        : "Not available locally";
  const missingTone =
    status === "loading"
      ? "loading"
      : status === "error" && isRemoteAttachment(attachment)
        ? "error"
        : "default";

  let body: ReactNode;
  if (image && previewSrc) {
    body = (
      <img
        ref={imgRef}
        className="attach-preview-img"
        src={previewSrc}
        alt={inline ? inline.title : attachment.filename}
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
            onTextReady={() => {
              if (findOpenRef.current) setTextEpoch((epoch) => epoch + 1);
            }}
            onImageLoad={() => setFitTick((tick) => tick + 1)}
          />
        ))}
      </div>
    );
  } else if (sheet && previewSrc) {
    body = <SheetPreview src={previewSrc} filename={attachment.filename} mime={attachment.mimeType ?? mimeFromSrc(previewSrc)} />;
  } else if (docx && previewSrc) {
    body = <DocxPreview src={previewSrc} onReady={() => setDocxEpoch((epoch) => epoch + 1)} />;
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
  } else if (audio && previewSrc) {
    body = <AudioPreviewPlayer id={attachment.id} src={previewSrc} filename={attachment.filename} />;
  } else if (video && previewSrc) {
    body = videoHandoff ? (
      <div
        className="video-preview-host"
        ref={(node) => {
          videoHostRef.current = node;
          if (node) videoHandoffRef.current?.bindHost(node);
        }}
      />
    ) : (
      <VideoPlayer src={previewSrc} filename={attachment.filename} />
    );
  } else if (pdf && previewSrc && !pdfFailed) {
    body = <PreviewLoading title="Loading preview" detail="Preparing this page…" />;
  } else if (status === "loading") {
    body = (
      <PreviewLoading title="Loading preview" detail={`Fetching this file from ${remoteSource}…`} />
    );
  } else if (!previewSrc) {
    body = (
      <EmptyState
        compact
        icon="paperclip"
        tone={missingTone}
        title={missingLabel}
        detail={
          isRemoteAttachment(attachment)
            ? loadError
              ? "Add the missing scope or check the connection, then try again."
              : "Check the connection and try again."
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
      ref={overlayRef}
      className={[
        "attach-preview-overlay",
        inline ? "is-inline-zoom" : "",
        docked ? "is-docked" : "",
        video && videoHandoff ? "is-video-handoff" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="presentation"
      onMouseDown={(event) => {
        downOnBackdropRef.current = event.target === event.currentTarget;
        // Docked: clicking the preview focuses it, so Esc/arrows/zoom keys land
        // here; clicking the composer focuses the draft. Click-only switching.
        if (docked && event.target instanceof Element) {
          const interactive = Boolean(
            event.target.closest(
              "button, input, textarea, select, a, [contenteditable='true'], .textLayer, .attach-preview-text, .docx-preview, iframe",
            ),
          );
          if (previewMouseDownFocuses(interactive)) dialogRef.current?.focus({ preventScroll: true });
        }
      }}
      onClick={(event) => {
        const closes = backdropClickCloses(downOnBackdropRef.current, event.target === event.currentTarget);
        downOnBackdropRef.current = false;
        if (closes) close(true);
      }}
    >
      {inline ? <div ref={scrimRef} className="inline-zoom-scrim" aria-hidden="true" /> : null}
      <div
        ref={dialogRef}
        className={["attach-preview-card file-preview-card", inline ? "is-inline-image" : "", sheet ? "has-sheet" : "", docx ? "has-docx" : "", audio ? "has-audio" : "", video ? "has-video" : "", video && videoHandoff ? "is-video-opening" : ""].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal={docked ? undefined : true}
        aria-labelledby="attach-preview-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <header className="attach-preview-header">
          <div className="attach-preview-heading">
            <span className="attach-preview-kicker">{inline ? "Inline image" : "Attachment"}</span>
            <strong id="attach-preview-title" title={inline ? inline.title : attachment.filename}>
              {inline ? inline.title : attachment.filename}
            </strong>
            {inline ? (
              inline.meta ? <span className="attach-preview-meta">{inline.meta}</span> : null
            ) : meta ? (
              <span className="attach-preview-meta">{meta}</span>
            ) : null}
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
        {findOpen && canFind ? (
          <AttachmentFindBar
            query={findQuery}
            index={findTotal ? findIndex % findTotal : 0}
            total={findTotal}
            onQuery={(value) => {
              setFindQuery(value);
              setFindIndex(0);
            }}
            onNext={() => stepFindRef.current(1)}
            onPrevious={() => stepFindRef.current(-1)}
            onClose={() => closeFindRef.current()}
            inputRef={findInputRef}
          />
        ) : null}
        <div
          className={["attach-preview-body", heldFrame || frame ? "is-locked" : "", textFile && textPreview ? "has-text" : "", sheet ? "has-sheet" : "", docx ? "has-docx" : ""].filter(Boolean).join(" ")}
          ref={(el) => {
            bodyRef.current = el;
            setScrollRoot(el);
          }}
          style={
            heldFrame || frame
              ? { width: (heldFrame ?? frame)!.viewW, height: (heldFrame ?? frame)!.viewH, boxSizing: "border-box" }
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
        <footer className={inline ? "attach-preview-footer is-inline-image" : "attach-preview-footer"}>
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
          {inline && pagerInfo?.show ? (
            <div className="inline-zoom-pager" role="group" aria-label="Images in this message">
              <button
                className="ghost-chip attach-zoom-btn inline-zoom-page"
                type="button"
                aria-label="Previous image"
                disabled={!pagerInfo.canPrev}
                onClick={() => page(-1)}
              >
                <ChevronLeft size={16} strokeWidth={1.75} aria-hidden />
              </button>
              <span className="inline-zoom-count" aria-live="polite">
                {pagerInfo.label}
              </span>
              <button
                className="ghost-chip attach-zoom-btn inline-zoom-page"
                type="button"
                aria-label="Next image"
                disabled={!pagerInfo.canNext}
                onClick={() => page(1)}
              >
                <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
          ) : null}
          {inline ? (
            <div className="attach-preview-actions">
              <DownloadMorphButton
                phase={downloadMorph.phase}
                disabled={!canDownload}
                title={canDownload ? undefined : missingLabel}
                selected={selectedKey === "download"}
                onClick={download}
                onFocus={() => canDownload && setSelectedKey("download")}
                onPointerEnter={() => canDownload && setSelectedKey("download")}
                onPointerLeave={() => setSelectedKey((key) => (key === "download" ? null : key))}
              />
              <button
                className={actionClass("copy")}
                type="button"
                data-attach-item=""
                data-attach-key="copy"
                disabled={!canDownload}
                onClick={copyImage}
                onFocus={() => canDownload && setSelectedKey("copy")}
                onPointerEnter={() => canDownload && setSelectedKey("copy")}
              >
                <Copy size={14} strokeWidth={1.75} aria-hidden />
                <span className="inline-zoom-copy-label" data-state={copyState}>
                  {copyState === "copied" ? "Copied" : copyState === "failed" ? "Couldn’t copy" : "Copy image"}
                </span>
              </button>
            </div>
          ) : (
            <div className="attach-preview-actions">
              <DownloadMorphButton
                phase={downloadMorph.phase}
                disabled={!canDownload}
                title={canDownload ? undefined : missingLabel}
                selected={selectedKey === "download"}
                onClick={download}
                onFocus={() => canDownload && setSelectedKey("download")}
                onPointerEnter={() => canDownload && setSelectedKey("download")}
                onPointerLeave={() => setSelectedKey((key) => (key === "download" ? null : key))}
              />
              <button
                className={actionClass("forward")}
                type="button"
                data-attach-item=""
                data-attach-key="forward"
                onClick={forward}
                onFocus={() => setSelectedKey("forward")}
                onPointerEnter={() => setSelectedKey("forward")}
              >
                <Forward size={14} strokeWidth={1.75} aria-hidden />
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
              ) : null}
              {driveReady ? (
              <button
                className={actionClass("drive")}
                type="button"
                data-attach-item=""
                data-attach-key="drive"
                title="Upload to Google Drive"
                onClick={() => setDriveOpen(true)}
                onFocus={() => setSelectedKey("drive")}
                onPointerEnter={() => setSelectedKey("drive")}
              >
                <img className="attach-action-drive" src={driveLogo} alt="" width={14} height={14} />
                Upload to Drive
              </button>
              ) : null}
            </div>
          )}
        </footer>
      </div>
      {driveOpen ? (
        <DriveFolderPickDialog
          onClose={() => setDriveOpen(false)}
          onUse={(folder) => {
            setDriveOpen(false);
            void saveAttachmentToDrive(usable, message, folder);
          }}
        />
      ) : null}
    </div>,
    docked && dock?.container ? dock.container : document.body,
  );
}
