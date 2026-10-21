import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { emailHtmlForRawDocument } from "../emailHtml";
import { frameDocumentHasFocus, publishFrameFocus } from "../messageFocus";
import { focusSelectedListRow } from "../surfaceFocus";
import { stepPersonItem } from "../personPopoverNav";
import type { ShortcutBinding } from "../shortcuts";
import { restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutKeys } from "./ShortcutHint";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

function htmlPreviewActionChips(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-html-preview-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

const INLINE_MIN = 180;
const INLINE_MAX = 760;

type Props = {
  html: string;
  /** sheet fills View Raw; inline sizes to the thread column. */
  variant?: "sheet" | "inline";
};

/** Sandboxed full-document render of an HTML email (Gmail-style, no mail JS). */
export function RawHtmlViewer({ html, variant = "sheet" }: Props) {
  const srcDoc = useMemo(() => emailHtmlForRawDocument(html), [html]);
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(INLINE_MIN);
  const inline = variant === "inline";

  useLayoutEffect(() => {
    if (!inline) return;
    const frame = ref.current;
    if (!frame) return;
    let cancelled = false;

    const measure = () => {
      if (cancelled) return;
      try {
        const doc = frame.contentDocument;
        if (!doc?.documentElement) return;
        const next = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0, INLINE_MIN);
        setHeight(Math.min(next + 2, INLINE_MAX));
      } catch {
        /* sandbox without same-origin */
      }
    };

    const cleanups: Array<() => void> = [];
    const onLoad = () => {
      measure();
      const doc = frame.contentDocument;
      if (!doc) return;
      if (inline) {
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
      for (const img of doc.images) {
        img.addEventListener("load", measure);
        img.addEventListener("error", measure);
        cleanups.push(() => {
          img.removeEventListener("load", measure);
          img.removeEventListener("error", measure);
        });
      }
    };

    frame.addEventListener("load", onLoad);
    if (frame.contentDocument?.readyState === "complete") onLoad();
    return () => {
      cancelled = true;
      frame.removeEventListener("load", onLoad);
      for (const stop of cleanups) stop();
    };
  }, [srcDoc, inline]);

  return (
    <iframe
      ref={ref}
      className={inline ? "raw-html-frame is-inline" : "raw-html-frame"}
      title={inline ? "Email" : "Rendered HTML"}
      sandbox={
        inline
          ? "allow-popups allow-popups-to-escape-sandbox allow-same-origin"
          : "allow-popups allow-popups-to-escape-sandbox"
      }
      srcDoc={srcDoc}
      referrerPolicy="no-referrer"
      style={inline ? { height, colorScheme: "light" } : undefined}
    />
  );
}

/** Full-size overlay of the same sandboxed HTML render used in-thread and View Raw. */
export function HtmlPreviewModal({
  html,
  title,
  returnFocus,
  onClose,
}: {
  html: string;
  title?: string;
  /** Opener that receives focus and the presence ring after Escape or keyboard Close. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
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
            <ShortcutKeys binding={ESCAPE_BINDING} />
          </button>
        </header>
        <div className="attach-preview-body html-preview-body">
          <RawHtmlViewer html={html} />
        </div>
        <footer className="attach-preview-footer">
          <p className="attach-preview-hints">
            <span>
              <ShortcutKeys binding={TAB_BINDING} />
              move
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              close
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
