import { useSyncExternalStore } from "react";
import { actions, getState } from "./store";
import { alignLabel } from "./threadBulk";
import { notifySidebarDragHover } from "./sidebarDragHover";
import {
  overlayLabel,
  placePane,
  sameZone,
  zoneFromPoint,
  zoneKey,
  type PlaceZone,
} from "./threadLayout";
import { eventMatchesShortcut } from "./shortcuts";
import { THREAD_SPLIT } from "./threadSplit";

export type SplitDragSnapshot = {
  active: boolean;
  zone: PlaceZone | null;
  conversationID: string | null;
};

export type SplitDragStart = {
  conversationID: string;
  title: string;
  snippet: string;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  /** List row / pin cell to clone as the drag ghost; omit for the simplified fallback card. */
  sourceEl?: HTMLElement | null;
};

type Session = SplitDragStart & {
  active: boolean;
  zone: PlaceZone | null;
  labelID: string | null;
  labelName: string | null;
  ghost: HTMLDivElement | null;
  /** Ghost cloned at pointer-down, mounted only once the drag threshold is crossed. */
  preparedGhost: HTMLDivElement | null;
  raf: number;
};

type LabelHit = { id: string; name: string };

const idle: SplitDragSnapshot = { active: false, zone: null, conversationID: null };
const listeners = new Set<() => void>();

let session: Session | null = null;
let workspaceEl: HTMLElement | null = null;
let listEl: HTMLElement | null = null;
let suppressClick = false;
let snapshot: SplitDragSnapshot = idle;

function emit() {
  const next: SplitDragSnapshot = session
    ? { active: session.active, zone: session.zone, conversationID: session.conversationID }
    : idle;
  if (
    next.active === snapshot.active &&
    next.conversationID === snapshot.conversationID &&
    sameZone(next.zone, snapshot.zone)
  ) {
    return;
  }
  snapshot = next;
  if (workspaceEl) workspaceEl.dataset.preview = next.active ? zoneKey(next.zone) : "none";
  for (const listener of listeners) listener();
}

export function getSplitDrag(): SplitDragSnapshot {
  return snapshot;
}

export function subscribeSplitDrag(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSplitDrag() {
  return useSyncExternalStore(subscribeSplitDrag, getSplitDrag, getSplitDrag);
}

export function setSplitDropTarget(el: HTMLElement | null) {
  workspaceEl = el;
}

export function setSplitListTarget(el: HTMLElement | null) {
  listEl = el;
}

export function listCardElement(conversationID: string): HTMLElement | null {
  const id = CSS.escape(conversationID);
  return (
    listEl?.querySelector<HTMLElement>(`.conv-row[data-conversation-id="${id}"]`) ??
    listEl?.querySelector<HTMLElement>(`.pin-cell[data-conversation-id="${id}"]`) ??
    listEl?.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`) ??
    null
  );
}

export function listCardRect(conversationID: string): DOMRect | null {
  return listCardElement(conversationID)?.getBoundingClientRect() ?? null;
}

export function consumeSplitDragClick() {
  if (!suppressClick) return false;
  suppressClick = false;
  return true;
}

export function beginSplitDrag(start: SplitDragStart, event: PointerEvent) {
  if (event.button !== 0) return;
  if (session) finish(false, event.clientX, event.clientY);
  // Clone the source row now, at pointer-down: once the drag activates the
  // real row gains .is-split-source (dimmed) and loses its hover chrome, so
  // a later clone would capture that state instead of the resting row.
  session = {
    ...start,
    active: false,
    zone: null,
    labelID: null,
    labelName: null,
    ghost: null,
    preparedGhost: cloneGhost(start),
    raf: 0,
  };
  const startX = event.clientX;
  const startY = event.clientY;
  const pointerId = event.pointerId;
  const captureOn = document.documentElement;

  let closed = false;
  const onMove = (move: PointerEvent) => {
    if (move.pointerId !== pointerId) return;
    const current = session;
    if (!current) return;
    if (!current.active) {
      if (Math.hypot(move.clientX - startX, move.clientY - startY) < THREAD_SPLIT.dragThreshold) return;
      current.active = true;
      try {
        captureOn.setPointerCapture(pointerId);
      } catch {
        /* some hosts reject capture on <html> */
      }
      current.ghost = mountGhost(current);
      placeGhost(current, move.clientX, move.clientY);
      document.documentElement.classList.add("is-thread-splitting");
      emit();
    }
    if (current.raf) cancelAnimationFrame(current.raf);
    const x = move.clientX;
    const y = move.clientY;
    current.raf = requestAnimationFrame(() => {
      current.raf = 0;
      if (session !== current) return;
      placeGhost(current, x, y);
      notifySidebarDragHover({ x, y });
      const label = labelUnderPoint(x, y);
      current.labelID = label?.id ?? null;
      current.labelName = label?.name ?? null;
      markLabelDrop(label?.id ?? null);
      const nextZone = label || overSidebar(x, y) ? null : hitZone(x, y, current.zone, current.conversationID);
      if (!sameZone(nextZone, current.zone)) {
        current.zone = nextZone;
        emit();
      }
    });
  };

  const end = (commit: boolean, x: number, y: number) => {
    if (closed) return;
    closed = true;
    detach();
    try {
      if (captureOn.hasPointerCapture(pointerId)) captureOn.releasePointerCapture(pointerId);
    } catch {
      /* already released */
    }
    finish(commit, x, y);
  };

  const onUp = (up: PointerEvent) => {
    if (up.pointerId !== pointerId) return;
    end(true, up.clientX, up.clientY);
  };
  const onCancel = (up: PointerEvent) => {
    if (up.pointerId !== pointerId) return;
    end(false, up.clientX, up.clientY);
  };
  const onKey = (key: KeyboardEvent) => {
    if (!eventMatchesShortcut(key, "menuClose")) return;
    key.preventDefault();
    end(false, startX, startY);
  };
  const onHide = () => end(false, startX, startY);

  const detach = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("blur", onHide);
    document.removeEventListener("visibilitychange", onHide);
  };

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("blur", onHide);
  document.addEventListener("visibilitychange", onHide);
}

function finish(commit: boolean, clientX: number, clientY: number) {
  const current = session;
  session = null;
  if (current?.raf) cancelAnimationFrame(current.raf);
  current?.ghost?.remove();
  markLabelDrop(null);
  document.documentElement.classList.remove("is-thread-splitting");
  if (workspaceEl) workspaceEl.dataset.preview = "none";
  if (current?.active) notifySidebarDragHover({ x: clientX, y: clientY });

  if (current?.active) {
    suppressClick = true;
    const stopClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    };
    window.addEventListener("click", stopClick, { capture: true, once: true });
    if (commit) {
      const label = labelUnderPoint(clientX, clientY);
      if (label) {
        alignLabel([current.conversationID], label.id, true);
      } else if (!overSidebar(clientX, clientY)) {
        const zone = hitZone(clientX, clientY, current.zone, current.conversationID) ?? current.zone;
        const live = getState();
        const resolution = placePane(live.threadLayout, live.selectedID, current.conversationID, zone);
        if (resolution && zone) actions().placeThread(current.conversationID, zone);
      }
    }
  }
  emit();
}

function labelUnderPoint(x: number, y: number): LabelHit | null {
  const el = document.elementFromPoint(x, y);
  const button = el?.closest<HTMLElement>("[data-sidebar-group='labels'][data-sidebar-stop]");
  const stop = button?.dataset.sidebarStop ?? "";
  if (!stop.startsWith("label:")) return null;
  const id = stop.slice("label:".length);
  if (!id) return null;
  return { id, name: button?.dataset.sidebarLabel || "label" };
}

function overSidebar(x: number, y: number): boolean {
  const sidebar = document.querySelector("[data-slot='sidebar-container']");
  if (!sidebar) return false;
  const box = sidebar.getBoundingClientRect();
  if (box.width < 8 || box.right < 0) return false;
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

let dropRow: HTMLElement | null = null;

function markLabelDrop(id: string | null) {
  const stop = id ? `label:${id.replace(/["\\]/g, "")}` : "";
  const next = stop
    ? document.querySelector<HTMLElement>(`[data-sidebar-stop="${stop}"]`)?.closest<HTMLElement>(".sidebar-nav-item") ?? null
    : null;
  if (dropRow === next) return;
  dropRow?.classList.remove("is-thread-drop");
  next?.classList.add("is-thread-drop");
  dropRow = next;
}

function hitZone(x: number, y: number, prev: PlaceZone | null, draggedID: string): PlaceZone | null {
  const live = getState();
  const dropOn = workspaceEl?.dataset.drop === "on";
  const rect = workspaceEl?.getBoundingClientRect();
  if (!rect || !dropOn) {
    const list = listEl?.getBoundingClientRect();
    if (list) return zoneFromPoint(x, y, { left: 0, top: 0, width: 0, height: 0 }, live.threadLayout, draggedID, prev, { list });
    return null;
  }
  const panes = [...(workspaceEl?.querySelectorAll<HTMLElement>("[data-pane-id]") ?? [])].map((el) => ({
    id: el.dataset.paneId ?? "",
    rect: el.getBoundingClientRect(),
  }));
  return zoneFromPoint(x, y, rect, live.threadLayout, draggedID, prev, {
    list: listEl?.getBoundingClientRect() ?? null,
    panes: panes.filter((item) => item.id),
  });
}

/**
 * Build the drag ghost from the source row/pin cell, or null when there is
 * no source element (mountGhost then falls back to the simplified card).
 * The clone is the resting row: hover chrome removed, no ids or
 * conversation id for document-wide lookups to trip over, aria-hidden and
 * inert. The wrapper carries the list pane's context classes (is-wide,
 * is-sidebar-closed) so ancestor-scoped row styling still applies once the
 * ghost is fixed-positioned on <body>, and is sized to the source rect.
 */
function cloneGhost(start: SplitDragStart): HTMLDivElement | null {
  const source = start.sourceEl;
  if (!source) return null;
  const rect = source.getBoundingClientRect();
  const width = rect.width || start.width;
  const height = rect.height || start.height;
  if (!width || !height) return null;

  const clone = source.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".conv-hover-cluster, .pin-more").forEach((el) => el.remove());
  clone.classList.remove(
    "is-split-source",
    "is-actions-open",
    "is-attach-drop",
    "is-file-drop",
    "is-invalid",
    "context-menu-return",
    "command-palette-return",
  );
  // Virtualized rows are absolutely placed via inline top; the ghost clone
  // fills its wrapper instead.
  clone.style.top = "";
  for (const el of [clone, ...clone.querySelectorAll("*")]) {
    el.removeAttribute("id");
    el.removeAttribute("data-conversation-id");
  }
  clone.setAttribute("aria-hidden", "true");
  clone.inert = true;

  const listPane = source.closest<HTMLElement>(".list-pane");
  const contextClasses = listPane
    ? [...listPane.classList].filter((name) => name !== "is-eject-target")
    : [];
  const ghost = document.createElement("div");
  ghost.className = ["thread-split-ghost", ...contextClasses].join(" ");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.width = `${width}px`;
  ghost.style.height = `${height}px`;
  if (source.classList.contains("conv-row")) {
    // Normally set inline on .list-rows; keep the row's own height in scope.
    ghost.style.setProperty("--conv-row-height", `${height}px`);
  }
  ghost.append(clone);
  return ghost;
}

function mountGhost(current: Session) {
  if (current.preparedGhost) {
    document.body.append(current.preparedGhost);
    return current.preparedGhost;
  }
  const ghost = document.createElement("div");
  ghost.className = "thread-split-ghost";
  ghost.style.width = `${Math.round(current.width)}px`;
  ghost.style.height = `${Math.round(current.height)}px`;
  const title = document.createElement("div");
  title.className = "thread-split-ghost-title";
  title.textContent = current.title;
  ghost.append(title);
  if (current.snippet) {
    const snippet = document.createElement("div");
    snippet.className = "thread-split-ghost-snippet";
    snippet.textContent = current.snippet;
    ghost.append(snippet);
  }
  document.body.append(ghost);
  return ghost;
}

function placeGhost(current: Session, clientX: number, clientY: number) {
  const ghost = current.ghost;
  if (!ghost) return;
  ghost.style.transform = `translate3d(${clientX - current.offsetX}px, ${clientY - current.offsetY}px, 0)`;
  const label = current.labelName ? `Add to ${current.labelName}` : overlayLabel(current.zone);
  ghost.dataset.zone = current.labelID ? "label" : zoneKey(current.zone);
  let hint = ghost.querySelector(".thread-split-ghost-hint");
  if (!label) {
    hint?.remove();
    return;
  }
  if (!hint) {
    hint = document.createElement("div");
    hint.className = "thread-split-ghost-hint";
    ghost.append(hint);
  }
  hint.textContent = label;
}
