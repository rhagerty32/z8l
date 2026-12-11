import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export function GridFullScreen({ html, onClose }: { html: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="z8l-grid-overlay" role="presentation" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="z8l-grid-stage"
        role="dialog"
        aria-modal="true"
        aria-label="Table"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="z8l-grid-stage-bar">
          <button type="button" className="z8l-grid-full" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="z8l-grid-stage-scroll" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>,
    document.body,
  );
}
