import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { emailHtmlForRawDocument } from "../emailHtml";
import { emailFromLinkClick } from "../messageLinks";
import { actions } from "../store";
import { threadMotionRuntime } from "../threadMotionLoader";
import { highlightHtmlTerms } from "../threadFind";
import { useSearchTerms } from "./HighlightedText";
import { frameDocumentHasFocus, publishFrameFocus } from "../messageFocus";
import { focusSelectedListRow } from "../surfaceFocus";
import { stepPersonItem } from "../personPopoverNav";
import { restoreContextMenuFocus } from "./ContextMenu";
import { frameHidesOwnScroll, htmlFrameStyle, INLINE_MIN, inlineFrameHeight, type HtmlFrameVariant } from "../htmlFrameSize";


function htmlPreviewActionChips(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-html-preview-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

const SHEET_MIN_W = 640;
const SHEET_MIN_H = 320;

function sheetLimit() {
  const maxW = Math.max(SHEET_MIN_W, Math.min(window.innerWidth * 0.9 - 48, window.innerWidth - 80));
  const maxH = Math.max(SHEET_MIN_H, Math.min(window.innerHeight * 0.9 - 180, window.innerHeight - 220));
  return { maxW, maxH };
}

type Props = {
  html: string;
  /** inline sizes to the thread column; fill takes the whole fullscreen preview; sheet is View Raw. */
  variant?: HtmlFrameVariant;
  /** True while the document or its images are still coming in. */
  onPendingChange?: (pending: boolean) => void;
  /** Drag a region in the rendered mail, then mark it as this sender's signature. */
  onMarkSignature?: (text: string) => void;
  /** When set, Looks good / Hold / Send now on a review card send in this thread. */
  reviewReply?: { conversationID: string; to: string };
};

type SignatureMark = { text: string; top: number; left: number; saved: boolean };

/** The vote on a review-card button. The label is what the reader clicks. */
function reviewVoteLabel(target: EventTarget | null): string | null {
  const node = target as { nodeType?: number; parentElement?: { closest?: (selector: string) => { textContent?: string | null } | null } ; closest?: (selector: string) => { textContent?: string | null } | null } | null;
  if (!node || node.nodeType == null) return null;
  const el = node.nodeType === 1 ? node : node.parentElement;
  const link = el?.closest?.("a");
  const label = (link?.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (label === "looks good") return "Looks good";
  if (label === "hold") return "Hold";
  if (label === "send now") return "Send early";
  return null;
}

function plainFromRange(range: Range): string {
  const doc = range.startContainer.ownerDocument;
  if (!doc) return range.toString().trim();
  const holder = doc.createElement("div");
  holder.appendChild(range.cloneContents());
  doc.body?.appendChild(holder);
  const text = (holder.innerText || holder.textContent || "").replace(/\u00a0/g, " ");
  holder.remove();
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Sandboxed full-document render of an HTML email (Gmail-style, no mail JS). */
function paintSearchMarks(doc: Document, terms: readonly string[]) {
  if (!doc.body) return;
  if (!doc.getElementById("z8l-search-mark")) {
    const style = doc.createElement("style");
    style.id = "z8l-search-mark";
    style.textContent =
      "mark.thread-find{background:color-mix(in srgb,#eab308 55%,transparent);color:inherit;border-radius:2px;padding:0 0.05em;}";
    doc.head?.appendChild(style);
  }
  highlightHtmlTerms(doc.body, terms);
}

export function RawHtmlViewer({ html, variant = "sheet", onPendingChange, onMarkSignature, reviewReply }: Props) {
  const searchTerms = useSearchTerms();
  const searchTermsRef = useRef(searchTerms);
  searchTermsRef.current = searchTerms;
  const srcDoc = useMemo(() => {
    const doc = emailHtmlForRawDocument(
      html,
      variant === "inline" ? { inlineQuotes: true } : { gmailQuotes: true },
    );
    if (!frameHidesOwnScroll(variant)) return doc;
    return doc.replace(
      "</head>",
      "<style>html,body{overflow:hidden;scrollbar-width:none;}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none;}</style></head>",
    );
  }, [html, variant]);
  const ref = useRef<HTMLIFrameElement>(null);
  const onPendingRef = useRef(onPendingChange);
  onPendingRef.current = onPendingChange;
  const [height, setHeight] = useState(INLINE_MIN);
  const [sheetBox, setSheetBox] = useState({ width: SHEET_MIN_W, height: SHEET_MIN_H });
  const inline = variant === "inline";
  const fill = variant === "fill";
  const onMarkRef = useRef(onMarkSignature);
  onMarkRef.current = onMarkSignature;
  const [mark, setMark] = useState<SignatureMark | null>(null);

  useLayoutEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let cancelled = false;
    let settled = false;
    const settle = () => {
      if (cancelled || settled) return;
      settled = true;
      onPendingRef.current?.(false);
    };
    onPendingRef.current?.(true);

    const measure = () => {
      if (cancelled) return;
      try {
        const doc = frame.contentDocument;
        if (!doc?.documentElement) return;
        // Chrome reports scrollHeight as at least the iframe height, so a frame
        // that was sized for a narrower column never shrinks after a resize.
        if (inline) {
          const previous = frame.style.height;
          frame.style.height = "1px";
          const contentHeight = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
          const next = inlineFrameHeight(contentHeight);
          frame.style.height = `${next}px`;
          if (previous !== `${next}px`) setHeight((prev) => (prev === next ? prev : next));
          return;
        }
        if (fill) return;
        const contentHeight = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
        const contentWidth = Math.max(doc.documentElement.scrollWidth, doc.body?.scrollWidth ?? 0);
        const { maxW, maxH } = sheetLimit();
        const wider = contentWidth > frame.clientWidth + 2;
        const width = Math.round(Math.min(maxW, Math.max(SHEET_MIN_W, wider ? contentWidth : SHEET_MIN_W)));
        const nextHeight = Math.round(Math.min(maxH, Math.max(SHEET_MIN_H, contentHeight + 2)));
        setSheetBox((prev) => (prev.width === width && prev.height === nextHeight ? prev : { width, height: nextHeight }));
      } catch {
        /* sandbox without same-origin */
      }
    };

    const cleanups: Array<() => void> = [];
    const giveUp = window.setTimeout(settle, 8000);
    cleanups.push(() => window.clearTimeout(giveUp));
    let armed = false;
    const onLoad = () => {
      if (cancelled || armed) return;
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      if (!doc.body.childElementCount && !(doc.body.textContent ?? "").trim()) return;
      armed = true;
      paintSearchMarks(doc, searchTermsRef.current);
      measure();
      if (inline) {
        // Web fonts, late CSS and lazy layout change the document's height after load. Follow it.
        let frameRaf = 0;
        let lastContent = -1;
        const onContent = () => {
          const contentHeight = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
          if (Math.abs(contentHeight - lastContent) < 2) return;
          lastContent = contentHeight;
          cancelAnimationFrame(frameRaf);
          frameRaf = requestAnimationFrame(measure);
        };
        const View = doc.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
        const Observer = View?.ResizeObserver ?? ResizeObserver;
        const inner = new Observer(onContent);
        if (doc.body) inner.observe(doc.body);
        cleanups.push(() => {
          inner.disconnect();
          cancelAnimationFrame(frameRaf);
        });
        void doc.fonts?.ready.then(() => {
          if (!cancelled) measure();
        });
        const onFrameKey = (event: KeyboardEvent) => {
          if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          focusSelectedListRow();
        };
        const syncFrameFocus = () => {
          requestAnimationFrame(() => {
            publishFrameFocus(frame, frameDocumentHasFocus(doc));
          });
        };
        doc.addEventListener("keydown", onFrameKey);
        doc.addEventListener("focusin", syncFrameFocus);
        doc.addEventListener("focusout", syncFrameFocus);
        cleanups.push(() => {
          doc.removeEventListener("keydown", onFrameKey);
          doc.removeEventListener("focusin", syncFrameFocus);
          doc.removeEventListener("focusout", syncFrameFocus);
          publishFrameFocus(frame, false);
        });
      }
      const onQuoteToggle = (event: Event) => {
        // Elements inside the iframe belong to its own realm, so `instanceof Element` from the host
        // is always false there. Check nodeType instead.
        const target = event.target as Element | null;
        if (!target || target.nodeType !== 1) return;
        const button = target.closest("[data-z8l-quote-toggle]");
        if (!button) return;
        const quote = button.nextElementSibling;
        if (!quote) return;
        event.preventDefault();
        const scroller = frame.closest<HTMLElement>(".thread-scroll");
        const before = frame.getBoundingClientRect().height;
        const buttonTop = button.getBoundingClientRect().top;
        const open = quote.classList.toggle("z8l-quote-collapsed") === false;
        button.setAttribute("aria-expanded", open ? "true" : "false");
        button.setAttribute("aria-label", open ? "Hide trimmed content" : "Show trimmed content");
        measure();
        threadMotionRuntime()?.animateQuoteFrame(frame, before, scroller, buttonTop);
      };
      const onMailLink = (event: Event) => {
        const vote = reviewVoteLabel(event.target);
        const reviewCard = /review window/i.test(doc.body?.innerText ?? "");
        if (vote && reviewCard && reviewReply) {
          event.preventDefault();
          event.stopPropagation();
          const email = emailFromLinkClick(event.target) || reviewReply.to;
          actions().sendReviewKeyword(reviewReply.conversationID, email, vote);
          return;
        }
        const email = emailFromLinkClick(event.target);
        if (!email) return;
        event.preventDefault();
        event.stopPropagation();
        actions().beginCompose({ to: email, toEmails: [email] });
      };
      doc.addEventListener("click", onQuoteToggle);
      doc.addEventListener("click", onMailLink);
      const onSelect = () => {
        if (!onMarkRef.current) return;
        const sel = doc.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setMark(null);
          return;
        }
        const range = sel.getRangeAt(0);
        const text = plainFromRange(range);
        if (text.length < 8) {
          setMark(null);
          return;
        }
        const rect = range.getBoundingClientRect();
        const frameRect = frame.getBoundingClientRect();
        const left = Math.max(8, Math.min(frameRect.left + rect.left, window.innerWidth - 188));
        const top = Math.max(8, Math.min(frameRect.top + rect.bottom + 8, window.innerHeight - 44));
        setMark({ text, top, left, saved: false });
      };
      doc.addEventListener("mouseup", onSelect);
      cleanups.push(() => {
        doc.removeEventListener("click", onQuoteToggle);
        doc.removeEventListener("click", onMailLink);
        doc.removeEventListener("mouseup", onSelect);
      });
      const waiting = Array.from(doc.images).filter((img) => !img.complete);
      const cap = window.setTimeout(settle, 6000);
      cleanups.push(() => window.clearTimeout(cap));
      if (waiting.length === 0) {
        settle();
      } else {
        let left = waiting.length;
        const one = () => {
          if (cancelled) return;
          measure();
          left -= 1;
          if (left <= 0) settle();
        };
        for (const img of waiting) {
          img.addEventListener("load", one);
          img.addEventListener("error", one);
          cleanups.push(() => {
            img.removeEventListener("load", one);
            img.removeEventListener("error", one);
          });
        }
      }
    };

    frame.addEventListener("load", onLoad);
    if (frame.contentDocument?.readyState === "complete") onLoad();
    if (inline) {
      let lastWidth = -1;
      const onWidth = () => {
        const width = frame.clientWidth;
        if (width === 0 || Math.abs(width - lastWidth) < 2) return;
        lastWidth = width;
        measure();
      };
      const ro = new ResizeObserver(onWidth);
      ro.observe(frame);
      cleanups.push(() => ro.disconnect());
    } else {
      window.addEventListener("resize", measure);
      cleanups.push(() => window.removeEventListener("resize", measure));
    }
    return () => {
      settle();
      cancelled = true;
      frame.removeEventListener("load", onLoad);
      for (const stop of cleanups) stop();
    };
  }, [srcDoc, inline, fill, reviewReply?.conversationID, reviewReply?.to]);

  useLayoutEffect(() => {
    setMark(null);
  }, [srcDoc]);

  useLayoutEffect(() => {
    const doc = ref.current?.contentDocument;
    if (!doc?.body || doc.readyState !== "complete") return;
    paintSearchMarks(doc, searchTerms);
  }, [searchTerms, srcDoc]);

  return (
    <>
      <iframe
        ref={ref}
        className={inline ? "raw-html-frame is-inline" : fill ? "raw-html-frame is-fill" : "raw-html-frame"}
        title={inline ? "Email" : "Rendered HTML"}
        sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
        srcDoc={srcDoc}
        referrerPolicy="no-referrer"
        style={htmlFrameStyle(variant, height, sheetBox)}
      />
      {mark && onMarkSignature
        ? createPortal(
            <button
              type="button"
              className="sig-mark-chip"
              style={{ top: mark.top, left: mark.left }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onMarkSignature(mark.text);
                setMark({ ...mark, saved: true });
              }}
            >
              {mark.saved ? "Signature saved" : "Mark as signature"}
            </button>,
            document.body,
          )
        : null}
    </>
  );
}

/** Full-size overlay of the same sandboxed HTML render used in-thread and View Raw. */
export function HtmlPreviewModal({
  html,
  title,
  returnFocus,
  onClose,
  onMarkSignature,
  reviewReply,
}: {
  html: string;
  title?: string;
  /** Opener that receives focus and the presence ring after Escape or keyboard Close. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  onMarkSignature?: (text: string) => void;
  reviewReply?: { conversationID: string; to: string };
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(returnFocus ?? null);
  returnFocusRef.current = returnFocus ?? null;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const heading = title?.trim() || "Email";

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
    const chips = htmlPreviewActionChips(dialogRef.current);
    const target = chips[0] ?? dialogRef.current;
    target?.focus({ preventScroll: true });
    if (chips[0]) setSelectedKey(chips[0].dataset.htmlPreviewKey ?? null);
    const id = window.requestAnimationFrame(() => {
      if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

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
      const chips = htmlPreviewActionChips(dialogRef.current);
      if (!chips.length) {
        dialogRef.current?.focus({ preventScroll: true });
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = target ? chips.indexOf(target) : -1;
      const next = chips[stepPersonItem(chips.length, active, "Tab", event.shiftKey)];
      next?.focus({ preventScroll: true });
      if (next?.dataset.htmlPreviewKey) setSelectedKey(next.dataset.htmlPreviewKey);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.tagName === "IFRAME" || target?.closest("iframe")) return;

    const chips = htmlPreviewActionChips(dialogRef.current);
    const activeChip = target ? chips.indexOf(target) : -1;

    if (event.key === "Enter" && activeChip < 0) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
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
      const next = chips[stepPersonItem(chips.length, activeChip, event.key)] ?? null;
      next?.focus({ preventScroll: true });
      setSelectedKey(next?.dataset.htmlPreviewKey ?? null);
    }
  };

  const chipClass = (key: string) =>
    ["attach-preview-chip", selectedKey === key ? "is-selected" : ""].filter(Boolean).join(" ");

  return createPortal(
    <div className="attach-preview-overlay" role="presentation" onClick={() => close(true)}>
      <div
        ref={dialogRef}
        className="attach-preview-card html-preview-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="html-preview-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <header className="attach-preview-header">
          <div className="attach-preview-heading">
            <span className="attach-preview-kicker">View raw</span>
            <strong id="html-preview-title" title={heading}>
              {heading}
            </strong>
          </div>
          <button
            className={chipClass("close")}
            type="button"
            data-html-preview-item=""
            data-html-preview-key="close"
            onClick={() => close(true)}
            onFocus={() => setSelectedKey("close")}
            onPointerEnter={() => setSelectedKey("close")}
          >
            Close
          </button>
        </header>
        <div className="attach-preview-body html-preview-body">
          <RawHtmlViewer html={html} variant="fill" onMarkSignature={onMarkSignature} reviewReply={reviewReply} />
        </div>
        <footer className="attach-preview-footer">
        </footer>
      </div>
    </div>,
    document.body,
  );
}
