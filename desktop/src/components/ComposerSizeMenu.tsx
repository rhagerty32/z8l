import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HEADING_OPTIONS, type HeadingTag } from "../editorSettings";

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
  const [position, setPosition] = useState({ bottom: 0, left: 0, width: 0 });
  const current = HEADING_OPTIONS.find((option) => option.id === value);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setPosition({
      bottom: window.innerHeight - rect.top + 6,
      left: rect.left,
      width: Math.max(rect.width, 200),
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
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
      {open ? (
        <div
          ref={popoverRef}
          className="composer-size-popover"
          role="listbox"
          aria-label="Text size"
          style={{
            position: "fixed",
            bottom: position.bottom,
            left: position.left,
            minWidth: position.width,
          }}
        >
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
        </div>
      ) : null}
    </div>
  );
}
