import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { HEADING_OPTIONS, type HeadingTag } from "../editorSettings";

const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

export function focusRing(el: HTMLElement | null | undefined) {
  el?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
}

function enabledItems(root: ParentNode, selector: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => !el.hasAttribute("disabled"));
}

/** Keep one toolbar or menu control in the tab order. */
export function primeRovingTab(root: ParentNode | null, selector: string, preferred?: HTMLElement | null) {
  if (!root) return;
  const items = enabledItems(root, selector);
  if (!items.length) return;
  const sole = items.filter((el) => el.tabIndex === 0);
  const chosen =
    (preferred && items.includes(preferred) ? preferred : null) ??
    items.find((el) => el === document.activeElement) ??
    (sole.length === 1 ? sole[0] : null) ??
    items[0];
  items.forEach((el) => {
    el.tabIndex = el === chosen ? 0 : -1;
  });
}

/** Move focus among enabled controls inside a toolbar or popover. */
export function focusSibling(event: ReactKeyboardEvent, selector: string): boolean {
  if (!MOVE_KEYS.has(event.key)) return false;
  const items = enabledItems(event.currentTarget, selector);
  if (!items.length) return false;
  const active = event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
  const current = active ? items.indexOf(active) : -1;
  if (current < 0) return false;
  event.preventDefault();
  const last = items.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? current === last
            ? 0
            : current + 1
          : current === 0
            ? last
            : current - 1;
  const target = items[next];
  if (!target) return true;
  items.forEach((el) => {
    el.tabIndex = el === target ? 0 : -1;
  });
  focusRing(target);
  return true;
}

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
      if (e.key !== "Escape") return;
      const inPopover = Boolean(popoverRef.current?.contains(e.target as Node));
      e.preventDefault();
      setOpen(false);
      if (inPopover) focusRing(triggerRef.current);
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

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const popover = popoverRef.current;
      if (!popover) return;
      const current =
        popover.querySelector<HTMLElement>('[data-size-item][aria-selected="true"]') ??
        popover.querySelector<HTMLElement>("[data-size-item]");
      focusRing(current);
      primeRovingTab(popover, "[data-size-item]", current);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div className={open ? "composer-size-menu is-open" : "composer-size-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className="composer-size-trigger"
        type="button"
        data-composer-tool=""
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Text size, ${current?.label ?? "Paragraph"}`}
        onMouseDown={(e) => {
          e.preventDefault();
          onMouseDown?.();
        }}
        onKeyDown={(e) => {
          if (open) return;
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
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
              onKeyDown={(event) => {
                focusSibling(event, "[data-size-item]");
              }}
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                minWidth: position.width,
                visibility: position.placed ? "visible" : "hidden",
              }}
            >
              <div className="composer-size-kicker">Text size</div>
              <div className="composer-size-well">
                <div className="composer-size-list">
                  {HEADING_OPTIONS.map((option) => {
                    const active = value === option.id;
                    return (
                      <button
                        key={option.id}
                        className={active ? "composer-size-option is-active" : "composer-size-option"}
                        type="button"
                        role="option"
                        data-size-item=""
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
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
