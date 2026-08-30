import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { shortcutKeyParts, type ShortcutBinding } from "../shortcuts";

type Placement = "auto" | "top" | "bottom" | "right";

const HOVER_DELAY_MS = 600;

export function ShortcutKeys({ binding }: { binding: ShortcutBinding }) {
  const keys = shortcutKeyParts(binding);

  return (
    <span className="shortcut-hint-keys">
      {keys.map((key, i) => (
        <kbd key={`${key}-${i}`} className="shortcut-keycap">{key}</kbd>
      ))}
    </span>
  );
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
  const [resolved, setResolved] = useState<"top" | "bottom" | "right">(
    placement === "top" ? "top" : placement === "right" ? "right" : "bottom",
  );
  const [offsetX, setOffsetX] = useState(0);

  const reposition = useCallback(() => {
    const anchor = anchorRef.current;
    const hint = hintRef.current;
    if (!anchor || !hint) return;

    const gap = 8;
    const margin = 10;
    const anchorRect = anchor.getBoundingClientRect();
    const hintWidth = hint.offsetWidth;
    const hintHeight = hint.offsetHeight;

    if (placement === "right") {
      setResolved("right");
      setOffsetX(0);
      return;
    }

    let vertical: "top" | "bottom" =
      placement === "top" ? "top" : placement === "bottom" ? "bottom" : "bottom";
    if (placement === "auto") {
      const spaceBelow = window.innerHeight - anchorRect.bottom;
      const spaceAbove = anchorRect.top;
      vertical =
        spaceBelow < hintHeight + gap && spaceAbove >= hintHeight + gap ? "top" : "bottom";
      if (vertical === "bottom" && spaceBelow < hintHeight + gap && spaceAbove > spaceBelow) {
        vertical = "top";
      }
    }

    const anchorCenter = anchorRect.left + anchorRect.width / 2;
    let left = anchorCenter - hintWidth / 2;
    if (left < margin) left = margin;
    if (left + hintWidth > window.innerWidth - margin) {
      left = window.innerWidth - margin - hintWidth;
    }

    setResolved(vertical);
    setOffsetX(left - anchorRect.left);
  }, [placement]);

  useLayoutEffect(() => {
    reposition();
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [reposition, binding, label]);

  useLayoutEffect(() => {
    return () => {
      if (showTimeoutRef.current) clearTimeout(showTimeoutRef.current);
    };
  }, []);

  const scheduleShow = () => {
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
      <span
        ref={hintRef}
        className={`shortcut-hint is-${resolved}${visible ? " is-visible" : ""}`}
        style={resolved === "right" ? undefined : { left: offsetX }}
      >
        <span className="shortcut-hint-label">{label}</span>
        {binding ? <ShortcutKeys binding={binding} /> : null}
      </span>
    </span>
  );
}
