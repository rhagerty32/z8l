import { Check, ChevronDown } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { COMPOSER_COMMAND_EVENT, composerIsActive, type ComposerCommand } from "../composerCommands";
import { HEADING_OPTIONS, type HeadingTag } from "../editorSettings";
import { menuMoveDelta, menuTypeaheadIndex, menuTypeaheadKey } from "../menuTypeahead";
import { formatShortcut, getBinding, useShortcutBindings, type ShortcutBinding } from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";

const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);
const RETURN_CLASS = "composer-format-return";

const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const J_BINDING: ShortcutBinding = { key: "j" };
const K_BINDING: ShortcutBinding = { key: "k" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };

function formatItemLabel(el: HTMLElement): string {
  return el.getAttribute("aria-label")?.trim() || el.textContent?.trim() || "";
}

/** Open this composer's menu when the palette or shortcut asks. */
export function useComposerMenuCommand(command: ComposerCommand, rootRef: { current: HTMLElement | null }, open: () => void) {
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const onCommand = (event: Event) => {
      if ((event as CustomEvent<ComposerCommand>).detail !== command) return;
      const wrap = rootRef.current?.closest(".composer-wrap");
      if (!(wrap instanceof HTMLElement) || !composerIsActive(wrap)) return;
      openRef.current();
    };
    window.addEventListener(COMPOSER_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMPOSER_COMMAND_EVENT, onCommand);
  }, [command, rootRef]);
}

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

export function formatItems(root: ParentNode | null, selector: string): HTMLElement[] {
  if (!root) return [];
  return enabledItems(root, selector);
}

export function focusFormatItem(items: HTMLElement[], target: HTMLElement | null | undefined) {
  if (!target) return;
  items.forEach((el) => {
    el.tabIndex = el === target ? 0 : -1;
  });
  focusRing(target);
}

/** Quiet presence ring on the toolbar trigger after Esc or a selection that closes. */
export function restoreComposerTrigger(trigger: HTMLElement | null) {
  if (!trigger?.isConnected) return;
  document.querySelectorAll(`.${RETURN_CLASS}`).forEach((node) => node.classList.remove(RETURN_CLASS));
  const paint = () => {
    if (!trigger.isConnected) return;
    trigger.classList.add(RETURN_CLASS);
    if (document.activeElement !== trigger) {
      trigger.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    }
  };
  paint();
  const frame = window.requestAnimationFrame(() => {
    if (!trigger.isConnected) return;
    const current = document.activeElement;
    const lost =
      !(current instanceof HTMLElement) ||
      current === document.body ||
      current === document.documentElement ||
      !current.isConnected;
    if (lost || current !== trigger) paint();
    else trigger.classList.add(RETURN_CLASS);
  });
  const clear = () => {
    window.cancelAnimationFrame(frame);
    trigger.classList.remove(RETURN_CLASS);
    trigger.removeEventListener("blur", clear);
  };
  trigger.addEventListener("blur", clear);
}

function stepFormatIndex(length: number, current: number, key: string, shiftTab = false): number {
  if (length <= 0) return -1;
  const last = length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const forward = key === "ArrowDown" || key === "ArrowRight" || (key === "Tab" && !shiftTab);
  if (forward) return current < 0 ? 0 : (current + 1) % length;
  return current < 0 ? last : (current - 1 + length) % length;
}

/** Arrow, Home/End, Enter/Space, Esc, and a Tab trap for one roving format popover. */
export function bindFormatPopoverKeys(
  popoverRef: { current: HTMLElement | null },
  triggerRef: { current: HTMLElement | null },
  selector: string,
  close: (restore: boolean) => void,
) {
  let typeBuffer = "";
  let typeAt = 0;
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || event.key === "Process") return;
    const popover = popoverRef.current;
    const trigger = triggerRef.current;
    const target = event.target;
    const inMenu = Boolean(popover && target instanceof Node && popover.contains(target));
    const onTrigger = target === trigger;
    if (!inMenu && !onTrigger && event.key !== "Escape") return;

    const list = formatItems(popover, selector);
    const active =
      target instanceof Element ? list.indexOf(target.closest<HTMLElement>(selector) ?? (target as HTMLElement)) : -1;
    const index = active >= 0 ? active : -1;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }

    if (!inMenu && !onTrigger) return;

    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      if (!list.length) return;
      focusFormatItem(list, list[stepFormatIndex(list.length, index, event.key, event.shiftKey)]);
      return;
    }

    const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
    const move = menuMoveDelta(event.key, mods);
    if (
      move ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") && (event.metaKey || event.ctrlKey || event.altKey)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      typeBuffer = "";
      if (!list.length) return;
      const moveKey = move === 1 ? "ArrowDown" : move === -1 ? "ArrowUp" : event.key;
      focusFormatItem(list, list[stepFormatIndex(list.length, index, moveKey)]);
      return;
    }

    const typed = menuTypeaheadKey(event.key, mods);
    if (typed && inMenu) {
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      if (now - typeAt > 700) typeBuffer = "";
      typeAt = now;
      typeBuffer += typed;
      const labels = list.map(formatItemLabel);
      let hit = menuTypeaheadIndex(labels, index, typeBuffer);
      if (hit < 0 && typeBuffer.length > 1) {
        typeBuffer = typed;
        hit = menuTypeaheadIndex(labels, index, typeBuffer);
      }
      if (hit >= 0) focusFormatItem(list, list[hit]);
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && inMenu) {
      event.preventDefault();
      event.stopPropagation();
      const item =
        index >= 0
          ? list[index]
          : (list.find((el) => el.getAttribute("aria-selected") === "true") ??
            list.find((el) => el.getAttribute("aria-pressed") === "true"));
      item?.click();
    }
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}

export function focusFormatItemFromPointer(event: ReactPointerEvent, selector: string) {
  const item = event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
  if (!item || item === document.activeElement || item.hasAttribute("disabled")) return;
  focusFormatItem(formatItems(event.currentTarget, selector), item);
}

export function FormatMenuHints({ open }: { open?: ShortcutBinding }) {
  return (
    <p className="composer-format-hints">
      {open ? (
        <span>
          <ShortcutKeys binding={open} />
          open
        </span>
      ) : null}
      <span>
        <ShortcutKeys binding={UP_BINDING} />
        <ShortcutKeys binding={DOWN_BINDING} />
        <ShortcutKeys binding={J_BINDING} />
        <ShortcutKeys binding={K_BINDING} />
        move
      </span>
      <span>
        <ShortcutKeys binding={ENTER_BINDING} />
        select
      </span>
      <span>
        <ShortcutKeys binding={ESCAPE_BINDING} />
        close
      </span>
    </p>
  );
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
  useShortcutBindings();
  const openBinding = getBinding("openTextSize");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 200, placed: false });
  const current = HEADING_OPTIONS.find((option) => option.id === value);

  useComposerMenuCommand("text-size", rootRef, () => setOpen(true));

  const close = (restore: boolean) => {
    restoreFocus.current = restore;
    setOpen(false);
  };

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

  useLayoutEffect(() => {
    if (open || !restoreFocus.current) return;
    restoreFocus.current = false;
    restoreComposerTrigger(triggerRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      e.preventDefault();
      close(true);
    };
    const onReflow = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    const unbind = bindFormatPopoverKeys(popoverRef, triggerRef, "[data-size-item]", close);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
      unbind();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let again = 0;
    const frame = window.requestAnimationFrame(() => {
      const popover = popoverRef.current;
      if (!popover) return;
      const items = formatItems(popover, "[data-size-item]");
      const currentItem =
        popover.querySelector<HTMLElement>('[data-size-item][aria-selected="true"]') ?? items[0];
      focusFormatItem(items, currentItem);
      again = window.requestAnimationFrame(() => {
        if (!popover.isConnected) return;
        if (!popover.contains(document.activeElement)) focusFormatItem(items, currentItem);
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(again);
    };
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
        title={`Text size (${formatShortcut(openBinding)})`}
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
        onClick={() => {
          if (open) close(true);
          else setOpen(true);
        }}
      >
        <span className="composer-size-label">Size</span>
        <span className={`composer-size-current is-${value}`}>{current?.label ?? "Paragraph"}</span>
        <ShortcutKeys binding={openBinding} />
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className={position.placed ? "composer-size-popover is-placed" : "composer-size-popover"}
              data-z8l-menu=""
              role="listbox"
              aria-label="Text size"
              onPointerOver={(event) => focusFormatItemFromPointer(event, "[data-size-item]")}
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
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onChange(option.id);
                          close(true);
                        }}
                      >
                        <span className={`composer-size-sample is-${option.id}`}>{option.label}</span>
                        {active ? (
                          <span className="composer-size-check">
                            <Check size={13} strokeWidth={2.25} aria-hidden />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
              <FormatMenuHints open={openBinding} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
