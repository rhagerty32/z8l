export type ThreadPickerKind = "label" | "snooze" | "move";

const RETURN_CLASS = "context-menu-return";

function restorePickerFocus(target: HTMLElement | null) {
  if (!target?.isConnected || typeof document === "undefined") return;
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

export type AnchorRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  left: number;
  right: number;
  bottom: number;
};

export type ThreadPickerRequest = {
  kind: ThreadPickerKind;
  conversationId: string;
  anchor: AnchorRect;
  returnFocus: HTMLElement | null;
  query: string;
  token: number;
};

function readAnchor(el: HTMLElement): AnchorRect {
  const rect = el.getBoundingClientRect();
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
  };
}

let request: ThreadPickerRequest | null = null;
let token = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function getThreadPicker(): ThreadPickerRequest | null {
  return request;
}

export function subscribeThreadPicker(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openThreadPicker(
  kind: ThreadPickerKind,
  conversationId: string,
  anchorEl: HTMLElement,
  options?: { query?: string },
): boolean {
  if (typeof document !== "undefined" && document.querySelector("[data-z8l-picker]")) return false;
  request = {
    kind,
    conversationId,
    anchor: readAnchor(anchorEl),
    returnFocus: anchorEl,
    query: options?.query ?? "",
    token: ++token,
  };
  emit();
  return true;
}

export function closeThreadPicker(restore = true) {
  const current = request;
  if (!current) return;
  request = null;
  emit();
  if (!restore) return;
  restorePickerFocus(current.returnFocus);
}
