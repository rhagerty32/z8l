import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { emailHtmlForRawDocument } from "../emailHtml";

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
  onClose,
}: {
  html: string;
  title?: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const heading = title?.trim() || "Email";

  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="attach-preview-overlay" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className="attach-preview-card html-preview-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="html-preview-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="attach-preview-header">
          <strong id="html-preview-title" title={heading}>
            {heading}
          </strong>
          <button className="ghost-chip" type="button" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="attach-preview-body html-preview-body">
          <RawHtmlViewer html={html} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
