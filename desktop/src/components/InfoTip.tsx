import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

/**
 * Small ⓘ icon with a hover/focus tooltip, portaled to <body> at z-100.
 *
 * Inline rendering gets clipped in Settings: .general-list-title and
 * .general-list both set overflow:hidden (and .settings-body scrolls), so an
 * absolutely positioned pill inside the row is cut off. The ui/tooltip portal
 * is z-50, under the settings overlay's z-60. Fixed positioning from the
 * icon's bounding rect avoids every clipping ancestor, and the pill is
 * clamped inside the viewport (flipping below the icon near the top edge).
 * It closes on scroll/resize so it never detaches from the icon.
 *
 * Usage: <InfoTip text="What this setting does." />
 * Drop it inline next to a label; it carries its own left margin and
 * baseline alignment, and clicks on it don't bubble to the row.
 */
export function InfoTip({ text }: { text: string }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipId = useId();
  const open = rect !== null;
  const show = () => setRect(btnRef.current?.getBoundingClientRect() ?? null);
  const hide = () => setRect(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setRect(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRect(null);
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const width = 240;
  const left = rect ? Math.max(8, Math.min(rect.left - 14, window.innerWidth - width - 8)) : 0;
  const below = rect ? rect.top < 96 : false;

  return (
    <span style={{ display: "inline-flex", verticalAlign: "-2px", marginLeft: 6 }}>
      <button
        ref={btnRef}
        type="button"
        aria-label={text}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(event) => event.stopPropagation()}
        style={{
          display: "inline-flex",
          padding: 2,
          border: 0,
          background: "none",
          color: open ? "var(--text-2)" : "var(--text-3)",
          cursor: "help",
        }}
      >
        <Info size={13} strokeWidth={1.75} aria-hidden />
      </button>
      {rect
        ? createPortal(
            <span
              id={tipId}
              role="tooltip"
              className="info-tip"
              style={{
                position: "fixed",
                zIndex: 100,
                left,
                ...(below ? { top: rect.bottom + 8 } : { bottom: window.innerHeight - rect.top + 8 }),
                width,
                padding: "8px 10px",
                border: "1px solid var(--surface-float-border)",
                borderRadius: 8,
                // Shared floating surface (#153): same colors as toasts,
                // popovers, and the Stats heatmap tip in the resolved
                // app theme. Never invert --text/--bg here — that painted
                // this tip white in dark mode.
                background: "var(--surface-float)",
                color: "var(--surface-float-fg)",
                fontSize: 12,
                fontWeight: 400,
                lineHeight: 1.45,
                whiteSpace: "normal",
                pointerEvents: "none",
                boxShadow: "var(--surface-float-shadow)",
              }}
            >
              {text}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
