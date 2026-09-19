import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HEADING_OPTIONS, type HeadingTag } from "../editorSettings";

const PAD = 8;

export function placeComposerPopover(trigger: DOMRect, width: number, height: number) {
  const maxLeft = Math.max(PAD, window.innerWidth - PAD - width);
  const maxTop = Math.max(PAD, window.innerHeight - PAD - height);
  let left = trigger.left;
  if (left + width > window.innerWidth - PAD) left = trigger.right - width;
  left = Math.min(Math.max(left, PAD), maxLeft);

  let top = trigger.top - 6 - height;
  if (top < PAD) top = trigger.bottom + 6;
  top = Math.min(Math.max(top, PAD), maxTop);
  return { left, top, width };
}

export function ComposerSizeMenu({
  value,
  onChange,
  onMouseDown,
}: {
  value: HeadingTag;
  onChange: (tag: HeadingTag) => void;
  onMouseDown?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 200, placed: false });
  const current = HEADING_OPTIONS.find((option) => option.id === value);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.max(rect.width, popover.offsetWidth, 200);
    const height = popover.offsetHeight;
    const next = placeComposerPopover(rect, width, height);
    setPosition((prev) =>
      prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.placed
        ? prev
        : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPosition((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (popover) ro.observe(popover);
    const raf = window.requestAnimationFrame(() => {
      const node = popoverRef.current;
      if (node && node !== popover) ro.observe(node);
      updatePosition();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onReflow = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, value]);

  return (
    <div className={open ? "composer-size-menu is-open" : "composer-size-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className="composer-size-trigger"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault();
          onMouseDown?.();
        }}
        onClick={() => setOpen((on) => !on)}
      >
        <span className="composer-size-label">Size</span>
        <span className={`composer-size-current is-${value}`}>{current?.label ?? "Paragraph"}</span>
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="composer-size-popover"
              role="listbox"
              aria-label="Text size"
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                minWidth: position.width,
                visibility: position.placed ? "visible" : "hidden",
              }}
            >
              <div className="composer-size-kicker">Text size</div>
              {HEADING_OPTIONS.map((option) => {
                const active = value === option.id;
                return (
                  <button
                    key={option.id}
                    className={active ? "composer-size-option is-active" : "composer-size-option"}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(option.id);
                      setOpen(false);
                    }}
                  >
                    <span className={`composer-size-sample is-${option.id}`}>{option.label}</span>
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
