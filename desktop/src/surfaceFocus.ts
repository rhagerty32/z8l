/** Keyboard focus across the mailbox, list, thread, and inspector. */

import { focusLatestMessage, focusMessageBubble, visibleMessageBubbles } from "./messageFocus.ts";

export type MailSurface = "sidebar" | "list" | "thread" | "inspector";

const ENTRY_NEXT: MailSurface[] = ["list", "thread", "sidebar", "inspector"];
const ENTRY_PREV: MailSurface[] = ["inspector", "thread", "list", "sidebar"];

const memory = new Map<MailSurface, WeakRef<HTMLElement>>();

/**
 * Move one step through the open surfaces.
 * With no current surface, next enters the list and previous enters the inspector.
 */
export function stepMailSurface(
  surfaces: readonly MailSurface[],
  current: MailSurface | null,
  delta: 1 | -1,
): MailSurface | null {
  if (surfaces.length === 0) return null;
  const index = current == null ? -1 : surfaces.indexOf(current);
  if (index < 0) {
    const preference = delta > 0 ? ENTRY_NEXT : ENTRY_PREV;
    return preference.find((surface) => surfaces.includes(surface)) ?? null;
  }
  return surfaces[(index + delta + surfaces.length) % surfaces.length];
}

export function surfaceOf(target: EventTarget | null): MailSurface | null {
  if (!(target instanceof Element)) return null;
  if (target.closest(".inspector-pane")) return "inspector";
  if (target.closest(".list-pane")) return "list";
  if (target.closest(".thread-workspace, .thread-pane")) return "thread";
  if (target.closest(".sidebar-nav-shell, [data-slot='sidebar-inner']")) return "sidebar";
  return null;
}

export function openMailSurfaces(root: ParentNode = document): MailSurface[] {
  const surfaces: MailSurface[] = [];
  if (root.querySelector(".sidebar-nav-shell [data-sidebar-nav-item]")) surfaces.push("sidebar");
  if (root.querySelector(".list-pane")) surfaces.push("list");
  if (root.querySelector(".thread-workspace, .thread-pane")) surfaces.push("thread");
  const inspector = root.querySelector<HTMLElement>(".inspector-pane");
  if (inspector && !inspector.hasAttribute("inert") && inspector.getAttribute("aria-hidden") !== "true") {
    surfaces.push("inspector");
  }
  return surfaces;
}

/** Remember the surface that currently holds focus, so a later step can return to it. */
export function rememberSurfaceFocus(target: EventTarget | null = document.activeElement) {
  const surface = surfaceOf(target);
  if (!surface || !(target instanceof HTMLElement)) return;
  memory.set(surface, new WeakRef(target));
}

export function focusAdjacentSurface(delta: 1 | -1, root: ParentNode = document): boolean {
  rememberSurfaceFocus();
  const surfaces = openMailSurfaces(root);
  const active = root === document ? document.activeElement : null;
  const current = surfaceOf(active);
  const next = stepMailSurface(surfaces, current, delta);
  if (!next) return false;
  return focusMailSurface(next, root);
}

export function focusMailSurface(surface: MailSurface, root: ParentNode = document): boolean {
  const target = targetFor(surface, root);
  if (!target) return false;
  memory.set(surface, new WeakRef(target));
  if (target.matches("[data-message-focus]")) focusMessageBubble(target);
  else placeFocus(target);
  const active = document.activeElement;
  return active === target || (active instanceof Node && target.contains(active));
}

function targetFor(surface: MailSurface, root: ParentNode): HTMLElement | null {
  if (surface === "sidebar") return sidebarTarget(root);
  if (surface === "list") return listTarget(root);
  if (surface === "thread") return threadTarget(root);
  return inspectorTarget(root);
}

function recall(surface: MailSurface, host: HTMLElement): HTMLElement | null {
  const el = memory.get(surface)?.deref();
  if (!(el instanceof HTMLElement) || !el.isConnected || !host.contains(el)) return null;
  if (el.closest("[inert]")) return null;
  if ("disabled" in el && (el as HTMLButtonElement).disabled) return null;
  return el;
}

function shownItems(root: ParentNode, selector: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    if (el.closest(".name-rename, [inert]")) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

function sidebarTarget(root: ParentNode): HTMLElement | null {
  const host = root.querySelector<HTMLElement>(".sidebar-nav-shell");
  if (!host) return null;
  const recalled = recall("sidebar", host);
  if (recalled) return recalled;
  const items = shownItems(host, "[data-sidebar-nav-item]");
  const active = items.find((el) => {
    const flag = el.getAttribute("data-active");
    return flag === "" || flag === "true";
  });
  return active ?? items[0] ?? host.querySelector<HTMLElement>("[data-sidebar-account]");
}

function listTarget(root: ParentNode): HTMLElement | null {
  const host = root.querySelector<HTMLElement>(".list-pane");
  if (!host) return null;
  const recalled = recall("list", host);
  if (recalled) return recalled;
  return (
    host.querySelector<HTMLElement>(".conv-row.is-selected") ??
    host.querySelector<HTMLElement>(".pin-cell.is-selected") ??
    host.querySelector<HTMLElement>(".conv-row, .pin-cell") ??
    host.querySelector<HTMLElement>(".empty-connect") ??
    host.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']")
  );
}

function threadTarget(root: ParentNode): HTMLElement | null {
  const host =
    root.querySelector<HTMLElement>(".thread-workspace") ?? root.querySelector<HTMLElement>(".thread-pane");
  if (!host) return null;
  const recalled = recall("thread", host);
  if (recalled) return recalled;
  if (host.querySelector(".compose-new")) {
    return (
      host.querySelector<HTMLElement>(".compose-new .composer-editor") ??
      host.querySelector<HTMLElement>(".compose-new .compose-cancel")
    );
  }
  const bubbles = visibleMessageBubbles(root);
  if (bubbles.length) return bubbles[bubbles.length - 1];
  return (
    host.querySelector<HTMLElement>(".empty-thread .empty-connect") ??
    host.querySelector<HTMLElement>(".thread-pane") ??
    host
  );
}

function inspectorTarget(root: ParentNode): HTMLElement | null {
  const host = root.querySelector<HTMLElement>(".inspector-pane");
  if (!host || host.hasAttribute("inert") || host.getAttribute("aria-hidden") === "true") return null;
  const recalled = recall("inspector", host);
  if (recalled) return recalled;
  const items = shownItems(host, "[data-inspector-item]");
  const selected = items.find((el) => {
    if (el.classList.contains("is-selected")) return true;
    const row = el.closest(".inspector-person, .inspector-label-row, .attach-card");
    return Boolean(row?.classList.contains("is-selected"));
  });
  return selected ?? items[0] ?? host.querySelector<HTMLElement>(".empty-connect") ?? host;
}

/** After J or K in the reading pane, land on the newest message of the thread that just opened. */
export function focusReadingAfterThreadChange() {
  const paint = () => {
    if (focusLatestMessage()) return;
    const pane =
      document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive)") ??
      document.querySelector<HTMLElement>(".thread-pane");
    if (!pane) return;
    placeFocus(pane);
  };
  if (typeof requestAnimationFrame !== "function") {
    paint();
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(paint));
}

/** ⎋ from the reading pane returns to the open thread's row, not an older list focus. */
export function focusSelectedListRow(root: ParentNode = document): boolean {
  const host = root.querySelector<HTMLElement>(".list-pane");
  if (!host) return false;
  const row =
    host.querySelector<HTMLElement>(".conv-row.is-selected, .pin-cell.is-selected") ??
    host.querySelector<HTMLElement>(".conv-row, .pin-cell");
  if (!row) return false;
  memory.set("list", new WeakRef(row));
  placeFocus(row);
  const active = document.activeElement;
  return active === row || (active instanceof Node && row.contains(active));
}

function placeFocus(el: HTMLElement) {
  if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  const rect = el.getBoundingClientRect();
  const offCanvas = rect.right <= 0 && Boolean(el.closest(".sidebar-nav-shell, [data-slot='sidebar']"));
  if (!offCanvas) el.scrollIntoView({ block: "nearest", inline: "nearest" });
}
