import { Check } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import type { ShortcutBinding } from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";

const MENU_PAD = 8;
const SUBMENU_OVERLAP = 4;
const SUBMENU_NUDGE = 6;
const SUBMENU_CLOSE_MS = 120;

function samePos(a: { left: number; top: number }, b: { left: number; top: number }) {
  return a.left === b.left && a.top === b.top;
}

function clampBox(left: number, top: number, width: number, height: number, pad = MENU_PAD) {
  const maxLeft = Math.max(pad, window.innerWidth - pad - width);
  const maxTop = Math.max(pad, window.innerHeight - pad - height);
  return {
    left: Math.min(Math.max(left, pad), maxLeft),
    top: Math.min(Math.max(top, pad), maxTop),
  };
}

/** Place a context menu at a click: prefer below/right of the point, flip, then clamp. */
export function placeContextMenu(x: number, y: number, width: number, height: number) {
  let left = x;
  let top = y;
  if (left + width > window.innerWidth - MENU_PAD) left = x - width;
  if (top + height > window.innerHeight - MENU_PAD) top = y - height;
  return clampBox(left, top, width, height);
}

/** Place a profile popover under an avatar. `end` aligns to the right edge (outgoing). */
export function placeAnchoredPopover(
  anchor: DOMRect,
  width: number,
  height: number,
  align: "start" | "end" | "auto" = "auto",
) {
  const resolved =
    align === "auto"
      ? anchor.right + width > window.innerWidth - MENU_PAD
        ? "end"
        : "start"
      : align;
  const left = resolved === "end" ? anchor.right - width : anchor.left;
  let top = anchor.bottom + MENU_PAD;
  if (top + height > window.innerHeight - MENU_PAD) {
    top = anchor.top - height - MENU_PAD;
  }
  return clampBox(left, top, width, height);
}

/** Place a nested submenu beside its parent item: prefer right, flip left/up, then clamp. */
export function placeSubmenu(trigger: DOMRect, width: number, height: number) {
  let left = trigger.right - SUBMENU_OVERLAP;
  if (left + width > window.innerWidth - MENU_PAD) {
    left = trigger.left - width + SUBMENU_OVERLAP;
  }
  let top = trigger.top - SUBMENU_NUDGE;
  if (top + height > window.innerHeight - MENU_PAD) {
    top = trigger.bottom - height + SUBMENU_NUDGE;
  }
  return clampBox(left, top, width, height);
}

function isInsideAppMenu(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("[data-z8l-menu]"));
}

function useFitOnScreen(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  fit: () => { left: number; top: number } | null,
  layoutKey?: string | number,
  seed?: { left: number; top: number },
) {
  const [pos, setPos] = useState(seed ?? { left: 0, top: 0 });
  const [placed, setPlaced] = useState(false);
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useLayoutEffect(() => {
    if (!enabled) {
      setPlaced(false);
      return;
    }
    const el = ref.current;
    if (!el) return;

    const apply = () => {
      const next = fitRef.current();
      if (!next) return;
      setPos((prev) => (samePos(prev, next) ? prev : next));
      setPlaced(true);
    };

    apply();
    const raf = window.requestAnimationFrame(apply);
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    window.addEventListener("resize", apply);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, [enabled, ref, layoutKey]);

  return { ...pos, placed };
}

export function ContextMenu({
  x,
  y,
  onClose,
  children,
}: {
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const originX = useRef(x);
  const originY = useRef(y);
  originX.current = x;
  originY.current = y;

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return placeContextMenu(originX.current, originY.current, rect.width, rect.height);
  }, []);

  const pos = useFitOnScreen(ref, true, fit, `${x},${y}`, { left: x, top: y });

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!isInsideAppMenu(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="menu"
      data-z8l-menu=""
      style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuDivider() {
  return <div className="menu-sep" role="separator" />;
}

export function MenuEmpty({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="menu-empty">
      <strong className="menu-empty-title">{title}</strong>
      {detail ? <span className="menu-empty-detail">{detail}</span> : null}
    </div>
  );
}

export function MenuItem({
  icon,
  hint,
  shortcut,
  checked,
  danger,
  disabled,
  children,
  onClick,
  className,
}: {
  icon?: ReactNode;
  hint?: ReactNode;
  shortcut?: ShortcutBinding;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  children: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const keys = shortcut?.key ? <ShortcutKeys binding={shortcut} /> : null;
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      aria-checked={checked || undefined}
      className={[danger ? "danger" : "", checked ? "is-checked" : "", className].filter(Boolean).join(" ") || undefined}
      onClick={onClick}
    >
      {icon ? <span className="menu-icon">{icon}</span> : null}
      <span className="menu-label">{children}</span>
      {keys ?? (hint != null && hint !== "" ? <span className="menu-hint">{hint}</span> : null)}
      {checked ? (
        <span className="menu-check">
          <Check size={13} strokeWidth={2.25} aria-hidden />
        </span>
      ) : null}
    </button>
  );
}

export function MenuSubmenu({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), SUBMENU_CLOSE_MS);
  };

  const fit = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return null;
    const rect = menu.getBoundingClientRect();
    return placeSubmenu(trigger.getBoundingClientRect(), rect.width, rect.height);
  }, []);

  const pos = useFitOnScreen(menuRef, open, fit);

  useEffect(() => () => cancelClose(), []);

  return (
    <div
      className={open ? "menu-sub is-open" : "menu-sub"}
      onPointerEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onPointerLeave={scheduleClose}
    >
      <button
        ref={triggerRef}
        type="button"
        className="menu-sub-trigger"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight" || event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            cancelClose();
            setOpen(true);
          }
          if (event.key === "ArrowLeft" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        {icon ? <span className="menu-icon">{icon}</span> : null}
        <span className="menu-label">{label}</span>
        <span className="menu-caret">
          <Icon name="chevronRight" size={12} />
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="menu nested"
              data-z8l-menu=""
              style={{
                left: pos.left,
                top: pos.top,
                visibility: pos.placed ? "visible" : "hidden",
              }}
              role="menu"
              onPointerEnter={() => {
                cancelClose();
                setOpen(true);
              }}
              onPointerLeave={scheduleClose}
              onContextMenu={(e) => e.preventDefault()}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
