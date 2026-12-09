export type RenameSurface = "list" | "thread";

type RenameRequest = {
  id: string;
  surface: RenameSurface;
  returnFocus: HTMLElement | null;
  token: number;
};

let request: RenameRequest | null = null;
let token = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function renameSurfaceOf(el: HTMLElement | null): RenameSurface {
  if (el?.closest(".conv-row, .pin-cell, .list-pane")) return "list";
  if (el?.closest(".thread-heading, .thread-header, .thread-pane, .thread-more")) return "thread";
  return document.querySelector(".thread-heading") ? "thread" : "list";
}

export function getRenameDialog(): RenameRequest | null {
  return request;
}

export function subscribeRenameDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openRenameDialog(id: string, returnFocus?: HTMLElement | null) {
  const focus =
    returnFocus ??
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  request = { id, surface: renameSurfaceOf(focus), returnFocus: focus, token: ++token };
  emit();
}

export function closeRenameDialog() {
  const focus = request?.returnFocus ?? null;
  request = null;
  emit();
  if (!focus?.isConnected) return;
  if (focus.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;
  focus.focus({ preventScroll: true });
}
