import { Check } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import type { ShortcutBinding } from "../shortcuts";
import { EmptyState } from "./EmptyState";
import { menuMoveDelta, menuTypeaheadIndex, menuTypeaheadKey } from "../menuTypeahead";
import { ShortcutKeys } from "./ShortcutHint";

const RETURN_CLASS = "context-menu-return";
const MENU_UP: ShortcutBinding = { key: "arrowup" };
const MENU_DOWN: ShortcutBinding = { key: "arrowdown" };
const MENU_J: ShortcutBinding = { key: "j" };
const MENU_K: ShortcutBinding = { key: "k" };
const MENU_ENTER: ShortcutBinding = { key: "enter" };
const MENU_ESC: ShortcutBinding = { key: "escape" };

/** Row or other opener that should receive focus when a context menu closes. */
export function contextMenuReturnTarget(from: EventTarget | null): HTMLElement | null {
  if (!(from instanceof Element)) return null;
  return (
    from.closest<HTMLElement>(".conv-row, .pin-cell") ??
    from.closest<HTMLElement>("button, a, input, textarea, select, [role='button']")
  );
}

/** Quiet presence ring on the opener after Esc or an outside close. */
export function restoreContextMenuFocus(target: HTMLElement | null) {
  if (!target?.isConnected) return;
  document.querySelectorAll(`.${RETURN_CLASS}`).forEach((node) => node.classList.remove(RETURN_CLASS));
  const paint = () => {
    if (!target.isConnected) return;
    target.classList.add(RETURN_CLASS);
    if (document.activeElement !== target) target.focus({ preventScroll: true });
  };
  paint();
  const frame = window.requestAnimationFrame(() => {
    if (!target.isConnected) return;
    if (document.activeElement !== target) paint();
    else target.classList.add(RETURN_CLASS);
  });
  const clear = () => {
    window.cancelAnimationFrame(frame);
    target.classList.remove(RETURN_CLASS);
    target.removeEventListener("blur", clear);
  };
  target.addEventListener("blur", clear);
}

const MENU_PAD = 8;
const SUBMENU_OVERLAP = 4;
const SUBMENU_NUDGE = 6;
const SUBMENU_CLOSE_MS = 120;

const MenuActiveContext = createContext<{ activeId: string | null } | null>(null);

type MenuLayer = {
  root: HTMLElement;
  close: (restoreFocus?: boolean) => void;
  setActiveId: (id: string | null) => void;
  nested: boolean;
  trigger: HTMLElement | null;
};

const layers: MenuLayer[] = [];
let typeBuffer = "";
let typeAt = 0;

function menuLabel(el: HTMLElement): string {
  return el.querySelector(".menu-label")?.textContent?.trim() ?? "";
}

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
  anchor: { left: number; right: number; top: number; bottom: number },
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

function collectItems(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-menu-item]")).filter((el) => {
    if (el.closest("[data-z8l-menu]") !== root) return false;
    return !("disabled" in el && (el as HTMLButtonElement).disabled);
  });
}

function itemId(el: HTMLElement | null): string | null {
  return el?.dataset.menuId ?? null;
}

function activate(layer: MenuLayer, item: HTMLElement | null) {
  layer.setActiveId(itemId(item));
  item?.focus({ preventScroll: true });
}

function stepIndex(length: number, current: number, key: string, shiftTab = false): number {
  if (length <= 0) return -1;
  const last = length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const forward = key === "ArrowDown" || (key === "Tab" && !shiftTab);
  if (forward) return current < 0 ? 0 : (current + 1) % length;
  return current < 0 ? last : (current - 1 + length) % length;
}

function openSubmenu(trigger: HTMLElement) {
  trigger.dispatchEvent(new CustomEvent("z8l-open-submenu"));
}

function onMenuKey(event: KeyboardEvent) {
  const layer = layers[layers.length - 1];
  if (!layer) return;
  const key = event.key;
  const items = collectItems(layer.root);
  const current =
    items.find((el) => el.classList.contains("is-active")) ??
    (event.target instanceof HTMLElement && items.includes(event.target) ? event.target : null);
  const index = current ? items.indexOf(current) : -1;

  if (key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    layer.close(true);
    return;
  }

  if (key === "Tab") {
    event.preventDefault();
    event.stopPropagation();
    if (!items.length) {
      layer.root.focus({ preventScroll: true });
      return;
    }
    const next = items[stepIndex(items.length, index, key, event.shiftKey)];
    activate(layer, next);
    return;
  }

  const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
  const move = menuMoveDelta(key, mods);
  if (move || key === "Home" || key === "End") {
    if (key === "Home" || key === "End") {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
    }
    const typing =
      event.target instanceof HTMLElement &&
      (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA" || event.target.isContentEditable);
    if (typing && move) return;
    event.preventDefault();
    event.stopPropagation();
    typeBuffer = "";
    if (!items.length) return;
    const moveKey = move === 1 ? "ArrowDown" : move === -1 ? "ArrowUp" : key;
    activate(layer, items[stepIndex(items.length, index, moveKey)]);
    return;
  }

  const typed = menuTypeaheadKey(key, mods);
  if (typed) {
    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    if (now - typeAt > 700) typeBuffer = "";
    typeAt = now;
    typeBuffer += typed;
    const labels = items.map(menuLabel);
    let hit = menuTypeaheadIndex(labels, index, typeBuffer);
    if (hit < 0 && typeBuffer.length > 1) {
      typeBuffer = typed;
      hit = menuTypeaheadIndex(labels, index, typeBuffer);
    }
    if (hit >= 0) activate(layer, items[hit]);
    return;
  }

  if (key === "ArrowRight") {
    const item = current ?? items[0];
    if (item?.getAttribute("aria-haspopup") === "menu") {
      event.preventDefault();
      event.stopPropagation();
      activate(layer, item);
      openSubmenu(item);
    }
    return;
  }

  if (key === "ArrowLeft") {
    if (layer.nested) {
      event.preventDefault();
      event.stopPropagation();
      layer.close(true);
    }
    return;
  }

  if (key === "Enter" || key === " ") {
    if (!current) return;
    event.preventDefault();
    event.stopPropagation();
    if (current.getAttribute("aria-haspopup") === "menu") {
      openSubmenu(current);
      return;
    }
    current.click();
  }
}

function registerLayer(layer: MenuLayer) {
  layers.push(layer);
  if (layers.length === 1) {
    window.addEventListener("keydown", onMenuKey, true);
  }
  return () => {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    if (layers.length === 0) {
      window.removeEventListener("keydown", onMenuKey, true);
    }
  };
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

function MenuHints() {
  return (
    <p className="menu-hints">
      <span>
        <ShortcutKeys binding={MENU_UP} />
        <ShortcutKeys binding={MENU_DOWN} />
        <ShortcutKeys binding={MENU_J} />
        <ShortcutKeys binding={MENU_K} />
        move
      </span>
      <span>
        <ShortcutKeys binding={MENU_ENTER} />
        select
      </span>
      <span>
        <ShortcutKeys binding={MENU_ESC} />
        close
      </span>
    </p>
  );
}

function MenuSurface({
  nested,
  trigger,
  onClose,
  className,
  style,
  menuRef,
  onPointerEnter,
  onPointerLeave,
  hints,
  initialItemLabel,
  openSubmenuLabel,
  children,
}: {
  nested?: boolean;
  trigger?: HTMLElement | null;
  onClose: (restoreFocus?: boolean) => void;
  className?: string;
  style?: CSSProperties;
  menuRef?: RefObject<HTMLDivElement | null>;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  hints?: boolean;
  initialItemLabel?: string | null;
  openSubmenuLabel?: string | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const primed = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const seedRef = useRef({ item: initialItemLabel ?? null, submenu: openSubmenuLabel ?? null });
  seedRef.current = { item: initialItemLabel ?? null, submenu: openSubmenuLabel ?? null };
  const triggerRef = useRef(trigger ?? null);
  triggerRef.current = trigger ?? null;

  useLayoutEffect(() => {
    if (menuRef) menuRef.current = ref.current;
  });

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const layer: MenuLayer = {
      root,
      close: (restoreFocus) => onCloseRef.current(restoreFocus),
      setActiveId,
      nested: Boolean(nested),
      get trigger() {
        return triggerRef.current;
      },
    };
    // Placement hides the menu until it is measured. Focusing during that
    // frame is a no-op, so retry once the surface is actually visible.
    const prime = () => {
      if (primed.current) return;
      if (getComputedStyle(root).visibility === "hidden") return;
      const items = collectItems(root);
      const seed = seedRef.current;
      const submenu = seed.submenu
        ? items.find((el) => el.dataset.submenuLabel === seed.submenu)
        : null;
      const named =
        !submenu && seed.item
          ? items.find((el) => el.querySelector(".menu-label")?.textContent?.trim() === seed.item)
          : null;
      const first = submenu ?? named ?? items[0];
      const target = first ?? root;
      if (first) setActiveId(itemId(first));
      target.focus({ preventScroll: true });
      if (document.activeElement === target) primed.current = true;
    };
    prime();
    const placement = new MutationObserver(prime);
    placement.observe(root, { attributes: true, attributeFilter: ["style"] });
    const frame = window.requestAnimationFrame(prime);
    const onPointer = (event: PointerEvent) => {
      const item = event.target instanceof Element ? event.target.closest("[data-menu-item]") : null;
      if (!(item instanceof HTMLElement) || item.closest("[data-z8l-menu]") !== root) return;
      if ("disabled" in item && (item as HTMLButtonElement).disabled) return;
      setActiveId(itemId(item));
    };
    root.addEventListener("pointerover", onPointer);
    const unregister = registerLayer(layer);
    return () => {
      primed.current = false;
      placement.disconnect();
      window.cancelAnimationFrame(frame);
      root.removeEventListener("pointerover", onPointer);
      unregister();
    };
  }, [nested]);

  useEffect(() => {
    const root = ref.current;
    const label = seedRef.current.submenu;
    if (!root || !label) return;
    const trigger = collectItems(root).find((el) => el.dataset.submenuLabel === label);
    if (!trigger) return;
    setActiveId(itemId(trigger));
    trigger.focus({ preventScroll: true });
    openSubmenu(trigger);
  }, [nested]);

  return (
    <MenuActiveContext.Provider value={{ activeId }}>
      <div
        ref={ref}
        className={className}
        data-z8l-menu=""
        style={style}
        role="menu"
        tabIndex={-1}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onContextMenu={(event) => event.preventDefault()}
      >
        {children}
        {hints ? <MenuHints /> : null}
      </div>
    </MenuActiveContext.Provider>
  );
}

export function ContextMenu({
  x,
  y,
  onClose,
  returnTo,
  initialItemLabel,
  openSubmenuLabel,
  children,
}: {
  x: number;
  y: number;
  onClose: () => void;
  returnTo?: HTMLElement | null;
  initialItemLabel?: string | null;
  openSubmenuLabel?: string | null;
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
  const returnToRef = useRef(returnTo ?? null);
  returnToRef.current = returnTo ?? null;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const close = useCallback((restore?: boolean) => {
    const target = restore ? returnToRef.current : null;
    onCloseRef.current();
    if (target) restoreContextMenuFocus(target);
  }, []);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (isInsideAppMenu(event.target)) return;
      event.preventDefault();
      close(true);
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [close]);

  return createPortal(
    <MenuSurface
      menuRef={ref}
      className="menu"
      hints
      initialItemLabel={initialItemLabel}
      openSubmenuLabel={openSubmenuLabel}
      onClose={close}
      style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
    >
      {children}
    </MenuSurface>,
    document.body,
  );
}

export function MenuDivider() {
  return <div className="menu-sep" role="separator" />;
}

export function MenuEmpty({ title, detail }: { title: string; detail?: string }) {
  return <EmptyState compact well title={title} detail={detail} />;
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
  const id = useId();
  const nav = useContext(MenuActiveContext);
  const active = nav?.activeId === id;
  const keys = shortcut?.key ? <ShortcutKeys binding={shortcut} /> : null;
  return (
    <button
      type="button"
      role="menuitem"
      data-menu-item=""
      data-menu-id={id}
      tabIndex={nav ? (active ? 0 : -1) : undefined}
      disabled={disabled}
      aria-checked={checked || undefined}
      className={
        [
          danger ? "danger" : "",
          checked ? "is-checked" : "",
          active ? "is-active" : "",
          className,
        ]
          .filter(Boolean)
          .join(" ") || undefined
      }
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
  shortcut,
  children,
}: {
  label: string;
  icon?: ReactNode;
  shortcut?: ShortcutBinding;
  children: ReactNode;
}) {
  const id = useId();
  const nav = useContext(MenuActiveContext);
  const active = nav?.activeId === id;
  const keys = shortcut?.key ? <ShortcutKeys binding={shortcut} /> : null;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const restoreTrigger = useRef(false);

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

  const openSub = useCallback(() => {
    cancelClose();
    setOpen(true);
  }, []);

  const closeSub = useCallback((restoreFocus?: boolean) => {
    cancelClose();
    restoreTrigger.current = Boolean(restoreFocus);
    setOpen(false);
  }, []);

  useLayoutEffect(() => {
    if (open || !restoreTrigger.current) return;
    restoreTrigger.current = false;
    const trigger = triggerRef.current;
    const parent = trigger?.closest("[data-z8l-menu]");
    if (!trigger || !(parent instanceof HTMLElement)) return;
    const parentLayer = layers.find((layer) => layer.root === parent);
    const restore = () => {
      parentLayer?.setActiveId(itemId(trigger));
      restoreContextMenuFocus(trigger);
    };
    restore();
    const raf = window.requestAnimationFrame(() => {
      if (document.activeElement !== trigger) restore();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const fit = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return null;
    const rect = menu.getBoundingClientRect();
    return placeSubmenu(trigger.getBoundingClientRect(), rect.width, rect.height);
  }, []);

  const pos = useFitOnScreen(menuRef, open, fit);

  useEffect(() => () => cancelClose(), []);

  useEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const onOpen = () => openSub();
    trigger.addEventListener("z8l-open-submenu", onOpen);
    return () => trigger.removeEventListener("z8l-open-submenu", onOpen);
  }, [openSub]);

  return (
    <div
      className={open ? "menu-sub is-open" : "menu-sub"}
      onPointerEnter={openSub}
      onPointerLeave={scheduleClose}
    >
      <button
        ref={triggerRef}
        type="button"
        className={["menu-sub-trigger", active ? "is-active" : ""].filter(Boolean).join(" ")}
        role="menuitem"
        data-menu-item=""
        data-menu-id={id}
        data-submenu-label={label}
        tabIndex={nav ? (active ? 0 : -1) : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={openSub}
      >
        {icon ? <span className="menu-icon">{icon}</span> : null}
        <span className="menu-label">{label}</span>
        {keys}
        <span className="menu-caret">
          <Icon name="chevronRight" size={12} />
        </span>
      </button>
      {open
        ? createPortal(
            <MenuSurface
              menuRef={menuRef}
              className="menu nested"
              nested
              hints
              trigger={triggerRef.current}
              onClose={closeSub}
              onPointerEnter={openSub}
              onPointerLeave={scheduleClose}
              style={{
                left: pos.left,
                top: pos.top,
                visibility: pos.placed ? "visible" : "hidden",
              }}
            >
              {children}
            </MenuSurface>,
            document.body,
          )
        : null}
    </div>
  );
}
