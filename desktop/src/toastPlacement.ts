/** Inset from the sidebar, account chip, or thread pane. */
export const TOAST_GAP_PX = 12;
/** Expanded sidebar is ~216px; keep the card inside that well. */
export const TOAST_SIDEBAR_MAX_WIDTH_PX = 220;
/** Fallback in the thread pane when the sidebar and the thread list are both gone. */
export const TOAST_THREAD_MAX_WIDTH_PX = 320;
/** Thread list uses the same card width as the expanded sidebar. */
export const TOAST_LIST_MAX_WIDTH_PX = TOAST_SIDEBAR_MAX_WIDTH_PX;
/** One confirmation row. */
export const TOAST_STACK_MIN_HEIGHT_PX = 40;
/** Icon rail is ~56px. Below this, the sidebar is not a toast host. */
export const TOAST_SIDEBAR_MIN_WIDTH_PX = 120;
/** Exit motion. Matches the CSS leave transition. */
export const TOAST_LEAVE_MS = 160;

export const TOAST_SIDEBAR_SELECTOR = '[data-slot="sidebar-inner"]';
export const TOAST_ACCOUNT_SELECTOR = "[data-sidebar-account]";
/** Queued-send row (Unsend / Send now) above the account chip. */
export const TOAST_SEND_QUEUE_SELECTOR = ".sidebar-send-queue";
export const TOAST_THREAD_SELECTOR = ".thread-pane:not(.is-inactive), .compose-new";
export const TOAST_HEADER_SELECTOR = ".thread-header, .compose-new-header";
export const TOAST_LIST_SELECTOR = ".mail-main .list-pane";

export type Box = { top: number; right: number; bottom: number; left: number };

export type ToastPlace = "sidebar" | "list" | "thread";

export type ToastDockOptions = {
  /** Pinned open. A hover peek is not enough to host a toast. */
  sidebarOpen?: boolean;
  /** Keep a toast on the host it first used. */
  lock?: ToastPlace;
  /** Queued-send row in the sidebar footer; the toast docks above it so
      Unsend / Send now stay clickable during the undo buffer. */
  sendQueue?: Box | null;
};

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

function listIsToastHost(list: Box | null, viewport: { width: number; height: number }): boolean {
  if (!list || !onScreen(list, viewport)) return false;
  return widthOf(list) >= 120;
}

function bottomDock(
  host: Box,
  viewport: { width: number; height: number },
  maxWidth: number,
  place: ToastPlace,
  bottomEdge = host.bottom,
  align: "start" | "center" = "start",
): ToastFrame {
  const width = clampWidth(widthOf(host), maxWidth);
  const inset = align === "center" ? Math.max(TOAST_GAP_PX, (widthOf(host) - width) / 2) : TOAST_GAP_PX;
  return {
    top: null,
    right: null,
    bottom: Math.round(viewport.height - bottomEdge + TOAST_GAP_PX),
    left: Math.round(host.left + inset),
    width,
    place,
  };
}

function sidebarDock(
  sidebar: Box,
  account: Box | null,
  viewport: { width: number; height: number },
  sendQueue?: Box | null,
): ToastFrame {
  let bottomEdge = account && account.top > sidebar.top && account.top < sidebar.bottom ? account.top : sidebar.bottom;
  // The queued-send row sits just above the account chip; docking at the
  // chip would cover its Unsend / Send now buttons with the toast card
  // (a click meant for Send now would land on the toast Undo instead).
  if (sendQueue && sendQueue.top > sidebar.top && sendQueue.top < bottomEdge) {
    bottomEdge = sendQueue.top;
  }
  return bottomDock(sidebar, viewport, TOAST_SIDEBAR_MAX_WIDTH_PX, "sidebar", bottomEdge);
}

function listDock(list: Box, viewport: { width: number; height: number }): ToastFrame {
  return bottomDock(list, viewport, TOAST_LIST_MAX_WIDTH_PX, "list", list.bottom, "center");
}

function threadDock(thread: Box, header: Box | null, viewport: { width: number; height: number }): ToastFrame {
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

function fallbackDock(): ToastFrame {
  return {
    top: null,
    right: null,
    bottom: TOAST_GAP_PX,
    left: TOAST_GAP_PX,
    width: TOAST_SIDEBAR_MAX_WIDTH_PX,
    place: "sidebar",
  };
}

/**
 * Expanded sidebar, above the account chip. If the sidebar is closed or
 * collapsed to an icon rail, the bottom of the thread list. If that list is
 * also gone, the top-right of the reading pane under its header.
 * A hover peek does not count as an open sidebar.
 */
export function toastDockFrame(
  sidebar: Box | null,
  account: Box | null,
  thread: Box | null,
  header: Box | null,
  viewport: { width: number; height: number },
  list: Box | null = null,
  options: ToastDockOptions = {},
): ToastFrame {
  const sidebarOpen = options.sidebarOpen !== false;
  const sidebarHost = sidebarOpen && sidebarIsToastHost(sidebar, viewport) && sidebar ? sidebar : null;
  if (options.lock === "list" && listIsToastHost(list, viewport) && list) return listDock(list, viewport);
  if (options.lock === "thread" && threadIsToastHost(thread, viewport) && thread) return threadDock(thread, header, viewport);
  if (options.lock === "sidebar" && sidebarHost) return sidebarDock(sidebarHost, account, viewport, options.sendQueue);
  if (sidebarHost) return sidebarDock(sidebarHost, account, viewport, options.sendQueue);
  if (listIsToastHost(list, viewport) && list) return listDock(list, viewport);
  if (threadIsToastHost(thread, viewport) && thread) return threadDock(thread, header, viewport);
  return fallbackDock();
}

/** A toast keeps the host it first used, even if the sidebar later opens. */
export function lockedToastPlace(born: ToastPlace | undefined, current: ToastPlace): ToastPlace {
  return born ?? current;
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
