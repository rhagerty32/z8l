import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { shortcutKeyParts, type ShortcutBinding } from "../shortcuts";

type Placement = "auto" | "top" | "bottom" | "right";

const HOVER_DELAY_MS = 600;
const GAP = 8;
const MARGIN = 10;

export function Keycaps({ parts }: { parts: string[] }) {
  return (
    <span className="shortcut-hint-keys">
      {parts.map((key, i) => (
        <kbd key={`${key}-${i}`} className="shortcut-keycap">{key}</kbd>
      ))}
    </span>
  );
}

export function ShortcutKeys({ binding }: { binding: ShortcutBinding }) {
  return <Keycaps parts={shortcutKeyParts(binding)} />;
}

/** Direct chord, then a go-to sequence when that action has both. */
export function ShortcutAlternates({
  binding,
  sequence = [],
}: {
  binding?: ShortcutBinding | null;
  sequence?: string[];
}) {
  const parts = sequence.filter((part) => part.length > 0);
  const showBinding = binding != null;
  const showSequence = parts.length > 0;
  if (!showBinding && !showSequence) return null;
  return (
    <>
      {showBinding ? <ShortcutKeys binding={binding} /> : null}
      {showBinding && showSequence ? <span className="shortcut-or">or</span> : null}
      {showSequence ? <Keycaps parts={parts} /> : null}
    </>
  );
}

function placeHint(
  anchor: DOMRect,
  hintWidth: number,
  hintHeight: number,
  placement: Placement,
): { top: number; left: number; resolved: "top" | "bottom" | "right" } {
  if (placement === "right") {
    let top = anchor.top + anchor.height / 2 - hintHeight / 2;
    let left = anchor.right + GAP;
    if (left + hintWidth > window.innerWidth - MARGIN) {
      left = Math.max(MARGIN, anchor.left - GAP - hintWidth);
    }
    top = Math.min(Math.max(MARGIN, top), window.innerHeight - MARGIN - hintHeight);
    return { top, left, resolved: "right" };
  }

  let vertical: "top" | "bottom" =
    placement === "top" ? "top" : placement === "bottom" ? "bottom" : "bottom";
  if (placement === "auto") {
    const spaceBelow = window.innerHeight - anchor.bottom;
    const spaceAbove = anchor.top;
    vertical =
      spaceBelow < hintHeight + GAP && spaceAbove >= hintHeight + GAP ? "top" : "bottom";
    if (vertical === "bottom" && spaceBelow < hintHeight + GAP && spaceAbove > spaceBelow) {
      vertical = "top";
    }
  }

  const top = vertical === "bottom" ? anchor.bottom + GAP : anchor.top - GAP - hintHeight;
  const center = anchor.left + anchor.width / 2;
  let left = center - hintWidth / 2;
  if (left < MARGIN) left = MARGIN;
  if (left + hintWidth > window.innerWidth - MARGIN) {
    left = window.innerWidth - MARGIN - hintWidth;
  }
  return { top, left, resolved: vertical };
}

export function ShortcutHint({
  label,
  binding,
  placement = "auto",
  children,
}: {
  label: string;
  binding?: ShortcutBinding;
  placement?: Placement;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const hintRef = useRef<HTMLSpanElement>(null);
  const showTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, resolved: "bottom" as "top" | "bottom" | "right" });

  const reposition = useCallback(() => {
    const anchor = anchorRef.current;
    const hint = hintRef.current;
    if (!anchor) return;
    const next = placeHint(
      anchor.getBoundingClientRect(),
      hint?.offsetWidth ?? 0,
      hint?.offsetHeight ?? 0,
      placement,
    );
    setCoords(next);
  }, [placement]);

  useLayoutEffect(() => {
    if (!visible) return;
    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [visible, reposition, binding, label]);

  useLayoutEffect(() => {
    return () => {
      if (showTimeoutRef.current) clearTimeout(showTimeoutRef.current);
    };
  }, []);

  const scheduleShow = () => {
    if (!binding) return;
    if (showTimeoutRef.current) clearTimeout(showTimeoutRef.current);
    showTimeoutRef.current = setTimeout(() => {
      reposition();
      setVisible(true);
    }, HOVER_DELAY_MS);
  };

  const hide = () => {
    if (showTimeoutRef.current) clearTimeout(showTimeoutRef.current);
    setVisible(false);
  };

  return (
    <span
      ref={anchorRef}
      className="shortcut-hint-anchor"
      onMouseEnter={scheduleShow}
      onMouseLeave={hide}
      onFocusCapture={scheduleShow}
      onBlurCapture={hide}
    >
      {children}
      {visible
        ? createPortal(
            <span
              ref={hintRef}
              className={`shortcut-hint is-portaled is-${coords.resolved} is-visible`}
              style={{ top: coords.top, left: coords.left }}
            >
              <span className="shortcut-hint-label">{label}</span>
              {binding ? <ShortcutKeys binding={binding} /> : null}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
