import { ChevronsUpDown, Reply, ReplyAll } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MenuItem, placeContextMenu } from "./ContextMenu";
import type { ReplyMode } from "./RecipientEditor";

const OPTIONS: { value: ReplyMode; label: string; icon: typeof Reply }[] = [
  { value: "replyAll", label: "Reply all", icon: ReplyAll },
  { value: "reply", label: "Reply", icon: Reply },
];

export function ReplyModeMenu({
  value,
  onChange,
}: {
  value: ReplyMode;
  onChange: (mode: ReplyMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const current = value === "reply" ? "Reply" : "Reply all";

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeContextMenu(
      rect.right - menu.offsetWidth,
      rect.bottom + 4,
      menu.offsetWidth,
      menu.offsetHeight,
    );
    setPos((prev) =>
      prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const menu = menuRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (menu) ro.observe(menu);
    const raf = window.requestAnimationFrame(updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  return (
    <div className="reply-mode" ref={rootRef}>
      <button
        ref={triggerRef}
        className="reply-mode-trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Choose Reply or Reply All"
        onClick={() => setOpen((on) => !on)}
      >
        {current}
        <ChevronsUpDown size={12} strokeWidth={2} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="menu menu-compact reply-mode-menu"
              data-z8l-menu=""
              role="menu"
              aria-label="Choose Reply or Reply All"
              style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
            >
              <div className="reply-mode-kicker">Addressing</div>
              {OPTIONS.map((option) => {
                const Icon = option.icon;
                return (
                  <MenuItem
                    key={option.value}
                    icon={<Icon size={14} strokeWidth={1.75} />}
                    checked={value === option.value}
                    onClick={() => {
                      onChange(option.value);
                      setOpen(false);
                    }}
                  >
                    {option.label}
                  </MenuItem>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
