type RenameRequest = {
  id: string;
  returnFocus: HTMLElement | null;
  token: number;
};

let request: RenameRequest | null = null;
let token = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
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
  request = { id, returnFocus: focus, token: ++token };
  emit();
}

export function closeRenameDialog() {
  const focus = request?.returnFocus ?? null;
  request = null;
  emit();
  if (!focus?.isConnected) return;
  focus.focus({ preventScroll: true });
}
