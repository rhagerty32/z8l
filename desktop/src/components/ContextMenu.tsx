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
import { EmptyState } from "./EmptyState";
import { menuItemForHotkey, menuMoveDelta, menuTypeaheadIndex, menuTypeaheadKey } from "../menuTypeahead";
import { aimApex, boxContains, bridgeContains, type MenuBox, type MenuPoint } from "../submenuTriangle";
import { isOverflowMenuTrigger } from "../overflowMenu";

const RETURN_CLASS = "context-menu-return";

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
/** How long the pointer may rest on another row inside the triangle before that row wins. */
const SUBMENU_REST_MS = 140;

type SubmenuGrace = {
  trigger: HTMLElement;
  menu: HTMLElement;
  apex: MenuPoint;
  from: MenuBox;
  to: MenuBox;
  close: () => void;
};

function snapshotBox(rect: DOMRect): MenuBox {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

let submenuGrace: SubmenuGrace | null = null;
let submenuGraceTimer: number | null = null;
const openSubmenus = new Map<() => void, HTMLElement | null>();

function ancestorSubmenuTriggers(from: HTMLElement | null): Set<HTMLElement> {
  const ancestors = new Set<HTMLElement>();
  let node: HTMLElement | null = from;
  while (node) {
    const menu = node.closest<HTMLElement>("[data-z8l-menu]");
    if (!menu) break;
    const parentTrigger = layers.find((entry) => entry.root === menu)?.trigger ?? null;
    if (!parentTrigger) break;
    ancestors.add(parentTrigger);
    node = parentTrigger;
  }
  return ancestors;
}

function closeOtherSubmenus(keep: () => void, trigger: HTMLElement | null) {
  const ancestors = ancestorSubmenuTriggers(trigger);
  for (const [close, otherTrigger] of [...openSubmenus.entries()]) {
    if (close === keep) continue;
    if (otherTrigger && ancestors.has(otherTrigger)) continue;
    close();
  }
}

function clearSubmenuGraceTimer() {
  if (submenuGraceTimer == null) return;
  window.clearTimeout(submenuGraceTimer);
  submenuGraceTimer = null;
}

function clearSubmenuGrace(trigger?: HTMLElement | null) {
  if (!submenuGrace) return;
  if (trigger && submenuGrace.trigger !== trigger) return;
  clearSubmenuGraceTimer();
  submenuGrace = null;
  window.removeEventListener("pointermove", onSubmenuGraceMove, true);
}

function menuItemAt(point: MenuPoint): HTMLElement | null {
  const el = document.elementFromPoint(point.x, point.y);
  if (!(el instanceof Element)) return null;
  const item = el.closest<HTMLElement>("[data-menu-item]");
  return item instanceof HTMLElement ? item : null;
}

function activateMenuItemAt(point: MenuPoint) {
  const item = menuItemAt(point);
  if (!item) return;
  const root = item.closest<HTMLElement>("[data-z8l-menu]");
  if (!root) return;
  const layer = layers.find((entry) => entry.root === root);
  if (!layer || layer.nested) return;
  layer.setActiveId(itemId(item));
  if (document.activeElement !== item) item.focus({ preventScroll: true });
}

function releaseSubmenuTrigger(trigger: HTMLElement | null) {
  if (!trigger) return;
  const parent = trigger.closest<HTMLElement>("[data-z8l-menu]");
  if (!parent) return;
  const active = parent.querySelector<HTMLElement>("[data-menu-item].is-active");
  if (active && active !== trigger) return;
  layers.find((entry) => entry.root === parent)?.setActiveId(null);
  if (document.activeElement === trigger) parent.focus({ preventScroll: true });
}

function bridgeStillHolds(trigger: HTMLElement, point: MenuPoint): boolean {
  const grace = submenuGrace;
  if (!grace || grace.trigger === trigger) return false;
  return bridgeContains(point, grace.apex, grace.from, grace.to);
}

function exitSubmenuGrace(point: MenuPoint | null) {
  const grace = submenuGrace;
  if (!grace) return;
  clearSubmenuGrace();
  grace.close();
  if (!point) {
    releaseSubmenuTrigger(grace.trigger);
    return;
  }
  activateMenuItemAt(point);
  const item = menuItemAt(point);
  if (item && item !== grace.trigger && item.getAttribute("aria-haspopup") === "menu") {
    openSubmenu(item);
  }
}

function scheduleSubmenuGraceRest(point: MenuPoint) {
  clearSubmenuGraceTimer();
  const snapshot = { x: point.x, y: point.y };
  submenuGraceTimer = window.setTimeout(() => {
    submenuGraceTimer = null;
    const grace = submenuGrace;
    if (!grace) return;
    const item = menuItemAt(snapshot);
    if (!item || item === grace.trigger) return;
    exitSubmenuGrace(snapshot);
  }, SUBMENU_REST_MS);
}

function onSubmenuGraceMove(event: PointerEvent) {
  const grace = submenuGrace;
  if (!grace) return;
  const point = { x: event.clientX, y: event.clientY };
  const menuBox = grace.menu.getBoundingClientRect();
  const triggerBox = grace.trigger.getBoundingClientRect();
  if (boxContains(menuBox, point)) {
    clearSubmenuGrace();
    return;
  }
  if (boxContains(triggerBox, point)) {
    clearSubmenuGrace();
    return;
  }
  if (!bridgeContains(point, grace.apex, grace.from, grace.to)) {
    exitSubmenuGrace(point);
    return;
  }
  const item = menuItemAt(point);
  if (item && item !== grace.trigger) scheduleSubmenuGraceRest(point);
  else clearSubmenuGraceTimer();
}

function armSubmenuGrace(grace: SubmenuGrace) {
  clearSubmenuGrace();
  submenuGrace = grace;
  window.addEventListener("pointermove", onSubmenuGraceMove, true);
}

/** Sibling rows stay quiet while the pointer is still heading into the open submenu. */
function submenuGraceHolds(item: HTMLElement, x: number, y: number): boolean {
  const grace = submenuGrace;
  if (!grace || item === grace.trigger) return false;
  const point = { x, y };
  if (bridgeContains(point, grace.apex, grace.from, grace.to)) return true;
  exitSubmenuGrace(null);
  return false;
}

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

/** Place a menu so its bottom edge sits just above a control. */
export function placeMenuAbove(x: number, anchorTop: number, width: number, height: number) {
  return clampBox(x, anchorTop - height - MENU_PAD, width, height);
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

/** The sidebar account chip toggles its own menu, so a second press can close it. */
function isAccountMenuTrigger(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest("[data-sidebar-account]")) &&
    Boolean(document.querySelector("[data-account-menu]"))
  );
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

  const inReaction =
    event.target instanceof Element && Boolean(event.target.closest(".react-picker, .react-row"));
  const typing =
    event.target instanceof HTMLElement &&
    (event.target.tagName === "INPUT" ||
      event.target.tagName === "TEXTAREA" ||
      event.target.isContentEditable);
  if (inReaction || typing) return;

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
    event.preventDefault();
    event.stopPropagation();
    typeBuffer = "";
    if (!items.length) return;
    const moveKey = move === 1 ? "ArrowDown" : move === -1 ? "ArrowUp" : key;
    activate(layer, items[stepIndex(items.length, index, moveKey)]);
    return;
  }

  const hot = menuItemForHotkey(items, key, mods);
  if (hot) {
    event.preventDefault();
    event.stopPropagation();
    typeBuffer = "";
    hot.click();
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
    if (current.getAttribute("aria-haspopup") === "menu" && current.dataset.menuActivate !== "click") {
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

function MenuSurface({
  nested,
  trigger,
  onClose,
  className,
  style,
  menuRef,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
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
  onPointerEnter?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerLeave?: (event: React.PointerEvent<HTMLDivElement>) => void;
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
      const seeded = submenu ?? named ?? null;
      if (seeded) setActiveId(itemId(seeded));
      const target = seeded ?? root;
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
      if (submenuGraceHolds(item, event.clientX, event.clientY)) return;
      setActiveId(itemId(item));
      if (document.activeElement !== item) item.focus({ preventScroll: true });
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
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onContextMenu={(event) => event.preventDefault()}
      >
        {children}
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
  placement = "point",
  children,
}: {
  x: number;
  y: number;
  onClose: () => void;
  returnTo?: HTMLElement | null;
  initialItemLabel?: string | null;
  openSubmenuLabel?: string | null;
  /** `above` keeps the menu above `y`, which is the top of the control that opened it. */
  placement?: "point" | "above";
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
    if (placement === "above") return placeMenuAbove(originX.current, originY.current, rect.width, rect.height);
    return placeContextMenu(originX.current, originY.current, rect.width, rect.height);
  }, [placement]);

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
      if (isInsideAppMenu(event.target) || isOverflowMenuTrigger(event.target) || isAccountMenuTrigger(event.target)) return;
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
  hotkey,
  checked,
  danger,
  disabled,
  title,
  children,
  onClick,
  className,
}: {
  icon?: ReactNode;
  hint?: ReactNode;
  /** Unchorded key that clicks this row while its menu is the top layer (`1`–`6` on Flag parsing issue). */
  hotkey?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  children: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const id = useId();
  const nav = useContext(MenuActiveContext);
  const active = nav?.activeId === id;
  return (
    <button
      type="button"
      role="menuitem"
      data-menu-item=""
      data-menu-id={id}
      data-menu-hotkey={hotkey || undefined}
      tabIndex={nav ? (active ? 0 : -1) : undefined}
      disabled={disabled}
      title={title}
      aria-keyshortcuts={hotkey || undefined}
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
      {hint != null && hint !== "" ? <span className="menu-hint">{hint}</span> : null}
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
  hint,
  children,
  onActivate,
  checked,
  unavailable,
}: {
  label: string;
  icon?: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  /** When set, a click on the row runs this action. Hover and the caret still open the submenu. */
  onActivate?: () => void;
  checked?: boolean;
  unavailable?: boolean;
}) {
  const id = useId();
  const nav = useContext(MenuActiveContext);
  const active = nav?.activeId === id;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const aimRef = useRef<MenuPoint | null>(null);
  const enterFrame = useRef(0);
  const [open, setOpen] = useState(false);
  const restoreTrigger = useRef(false);

  const rememberAim = (event: React.PointerEvent) => {
    const next = { x: event.clientX, y: event.clientY };
    const prev = aimRef.current;
    if (!prev) {
      aimRef.current = next;
      return;
    }
    const trigger = triggerRef.current?.getBoundingClientRect();
    const menuRect = menuRef.current?.getBoundingClientRect();
    const menuReady = Boolean(menuRect && menuRect.width > 1 && menuRect.height > 1);
    const submenuOnRight = menuReady
      ? menuRect!.left + menuRect!.width / 2 >= (trigger?.left ?? next.x)
      : true;
    const edge = menuReady
      ? submenuOnRight
        ? menuRect!.left
        : menuRect!.right
      : submenuOnRight
        ? (trigger?.right ?? next.x)
        : (trigger?.left ?? next.x);
    const prevDist = submenuOnRight ? edge - prev.x : prev.x - edge;
    const nextDist = submenuOnRight ? edge - next.x : next.x - edge;
    if (nextDist > prevDist) aimRef.current = next;
  };

  const movingWithinSub = (event: React.PointerEvent) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return false;
    return Boolean(triggerRef.current?.contains(next) || menuRef.current?.contains(next));
  };

  const closeSelf = useCallback(() => {
    setOpen(false);
  }, []);

  const openSub = useCallback(() => {
    const trigger = triggerRef.current;
    clearSubmenuGrace();
    if (trigger) {
      const parent = trigger.closest<HTMLElement>("[data-z8l-menu]");
      layers.find((entry) => entry.root === parent)?.setActiveId(itemId(trigger));
    }
    closeOtherSubmenus(closeSelf, trigger);
    openSubmenus.set(closeSelf, trigger);
    setOpen(true);
  }, [closeSelf]);

  const closeSub = useCallback((restoreFocus?: boolean) => {
    clearSubmenuGrace(triggerRef.current);
    restoreTrigger.current = Boolean(restoreFocus);
    setOpen(false);
  }, []);

  const dismissSub = () => {
    setOpen(false);
    releaseSubmenuTrigger(triggerRef.current);
  };

  const leaveSub = (event: React.PointerEvent) => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    // A text field inside the submenu (the parser-flag "Other" row) keeps it
    // open while typing, even if the pointer drifts off the menu.
    const focused = document.activeElement;
    if (
      menu &&
      focused instanceof HTMLElement &&
      menu.contains(focused) &&
      (focused.tagName === "INPUT" || focused.tagName === "TEXTAREA" || focused.isContentEditable)
    ) {
      return;
    }
    if (movingWithinSub(event)) {
      clearSubmenuGrace(trigger);
      return;
    }
    if (!trigger || !menu) {
      dismissSub();
      return;
    }
    const point = { x: event.clientX, y: event.clientY };
    const triggerBox = trigger.getBoundingClientRect();
    const menuBox = menu.getBoundingClientRect();
    if (boxContains(triggerBox, point) || boxContains(menuBox, point)) return;
    const fromMenu = event.currentTarget === menu;
    const from = fromMenu ? menuBox : triggerBox;
    const to = fromMenu ? triggerBox : menuBox;
    if (to.width < 1 || to.height < 1) {
      dismissSub();
      return;
    }
    const fromBox = snapshotBox(from);
    const toBox = snapshotBox(to);
    const apex = aimApex(point, aimRef.current, fromBox);
    if (!bridgeContains(point, apex, fromBox, toBox)) {
      dismissSub();
      return;
    }
    armSubmenuGrace({
      trigger,
      menu,
      apex,
      from: fromBox,
      to: toBox,
      close: dismissSub,
    });
    const item = menuItemAt(point);
    if (item && item !== trigger) scheduleSubmenuGraceRest(point);
  };

  useEffect(() => {
    if (!open) {
      openSubmenus.delete(closeSelf);
      clearSubmenuGrace(triggerRef.current);
      return;
    }
    openSubmenus.set(closeSelf, triggerRef.current);
    return () => {
      openSubmenus.delete(closeSelf);
      clearSubmenuGrace(triggerRef.current);
    };
  }, [open, closeSelf]);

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
      onPointerEnter={(event) => {
        aimRef.current = { x: event.clientX, y: event.clientY };
        const point = { x: event.clientX, y: event.clientY };
        window.cancelAnimationFrame(enterFrame.current);
        enterFrame.current = window.requestAnimationFrame(() => {
          const trigger = triggerRef.current;
          if (!trigger || bridgeStillHolds(trigger, point)) return;
          openSub();
        });
      }}
      onPointerMove={rememberAim}
      onPointerLeave={(event) => {
        window.cancelAnimationFrame(enterFrame.current);
        leaveSub(event);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={
          ["menu-sub-trigger", active ? "is-active" : "", checked ? "is-checked" : "", unavailable ? "is-unavailable" : ""]
            .filter(Boolean)
            .join(" ")
        }
        role="menuitem"
        data-menu-item=""
        data-menu-id={id}
        data-submenu-label={label}
        data-menu-activate={onActivate ? "click" : undefined}
        tabIndex={nav ? (active ? 0 : -1) : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-checked={checked || undefined}
        onClick={(event) => {
          if (!onActivate) {
            openSub();
            return;
          }
          const caret = (event.target as HTMLElement | null)?.closest?.(".menu-caret");
          if (caret) {
            openSub();
            return;
          }
          if (unavailable) return;
          onActivate();
        }}
      >
        {icon ? <span className="menu-icon">{icon}</span> : null}
        <span className="menu-label">{label}</span>
        {hint != null && hint !== "" ? <span className="menu-hint">{hint}</span> : null}
        {checked ? (
          <span className="menu-check">
            <Check size={13} strokeWidth={2.25} aria-hidden />
          </span>
        ) : null}
        <span
          className="menu-caret"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openSub();
          }}
        >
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
              onPointerEnter={(event) => {
                rememberAim(event);
                openSub();
              }}
              onPointerMove={rememberAim}
              onPointerLeave={leaveSub}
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
