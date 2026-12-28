/** Inset from the sidebar, account chip, or thread pane. */
export const TOAST_GAP_PX = 12;
/** Expanded sidebar is ~216px; keep the card inside that well. */
export const TOAST_SIDEBAR_MAX_WIDTH_PX = 220;
/** Fallback in the thread pane when the sidebar is hidden or an icon rail. */
export const TOAST_THREAD_MAX_WIDTH_PX = 320;
/** One confirmation row. */
export const TOAST_STACK_MIN_HEIGHT_PX = 40;
/** Icon rail is ~56px. Below this, the sidebar is not a toast host. */
export const TOAST_SIDEBAR_MIN_WIDTH_PX = 120;
/** Exit motion. Matches the CSS leave transition. */
export const TOAST_LEAVE_MS = 160;

export const TOAST_SIDEBAR_SELECTOR = '[data-slot="sidebar-inner"]';
export const TOAST_ACCOUNT_SELECTOR = "[data-sidebar-account]";
export const TOAST_THREAD_SELECTOR = ".thread-pane:not(.is-inactive), .compose-new";
export const TOAST_HEADER_SELECTOR = ".thread-header, .compose-new-header";

export type Box = { top: number; right: number; bottom: number; left: number };

export type ToastPlace = "sidebar" | "thread";

export type ToastFrame = {
  top: number | null;
  right: number | null;
  bottom: number | null;
  left: number | null;
  width: number;
  place: ToastPlace;
};

function widthOf(box: Box): number {
  return box.right - box.left;
}

function heightOf(box: Box): number {
  return box.bottom - box.top;
}

function onScreen(box: Box, viewport: { width: number; height: number }): boolean {
  if (widthOf(box) < 8 || heightOf(box) < 8) return false;
  if (box.right <= 8 || box.left >= viewport.width - 8) return false;
  if (box.bottom <= 8 || box.top >= viewport.height - 8) return false;
  return true;
}

/** True when the left nav is expanded and on screen — not closed, not the icon rail. */
export function sidebarIsToastHost(sidebar: Box | null, viewport: { width: number; height: number }): boolean {
  if (!sidebar || !onScreen(sidebar, viewport)) return false;
  return widthOf(sidebar) >= TOAST_SIDEBAR_MIN_WIDTH_PX;
}

function clampWidth(boxWidth: number, max: number): number {
  return Math.min(max, Math.max(168, boxWidth - TOAST_GAP_PX * 2));
}

function threadIsToastHost(thread: Box | null, viewport: { width: number; height: number }): boolean {
  if (!thread || !onScreen(thread, viewport)) return false;
  return widthOf(thread) >= 120;
}

/**
 * Expanded sidebar, above the account chip. If the sidebar is closed or
 * collapsed to an icon rail, the top-right of the reading pane under its header.
 */
export function toastDockFrame(
  sidebar: Box | null,
  account: Box | null,
  thread: Box | null,
  header: Box | null,
  viewport: { width: number; height: number },
): ToastFrame {
  if (sidebarIsToastHost(sidebar, viewport) && sidebar) {
    const bottomEdge = account && account.top > sidebar.top && account.top < sidebar.bottom ? account.top : sidebar.bottom;
    return {
      top: null,
      right: null,
      bottom: Math.round(viewport.height - bottomEdge + TOAST_GAP_PX),
      left: Math.round(sidebar.left + TOAST_GAP_PX),
      width: clampWidth(widthOf(sidebar), TOAST_SIDEBAR_MAX_WIDTH_PX),
      place: "sidebar",
    };
  }
  if (threadIsToastHost(thread, viewport) && thread) {
    const topAnchor = header && header.bottom > thread.top && header.bottom < thread.bottom ? header.bottom : thread.top;
    return {
      top: Math.round(topAnchor + TOAST_GAP_PX),
      right: Math.round(viewport.width - thread.right + TOAST_GAP_PX),
      bottom: null,
      left: null,
      width: clampWidth(widthOf(thread), TOAST_THREAD_MAX_WIDTH_PX),
      place: "thread",
    };
  }
  return {
    top: null,
    right: null,
    bottom: TOAST_GAP_PX,
    left: TOAST_GAP_PX,
    width: TOAST_SIDEBAR_MAX_WIDTH_PX,
    place: "sidebar",
  };
}

export function toastFrameStyle(frame: ToastFrame): Record<string, string> {
  return {
    "--toast-top": frame.top == null ? "auto" : `${frame.top}px`,
    "--toast-right": frame.right == null ? "auto" : `${frame.right}px`,
    "--toast-bottom": frame.bottom == null ? "auto" : `${frame.bottom}px`,
    "--toast-left": frame.left == null ? "auto" : `${frame.left}px`,
    "--toast-width": `${frame.width}px`,
  };
}
