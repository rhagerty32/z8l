/** The list row that matches the open subthread. Null while the main thread is the one on screen. */
let childID: string | null = null;
/** Parent whose subthread is open, including before the lift finishes. */
let openParentID: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function setForwardListFocus(id: string | null) {
  if (childID === id) return;
  childID = id;
  emit();
}

export function setForwardOpenParent(id: string | null) {
  if (openParentID === id) return;
  openParentID = id;
  emit();
}

export function getForwardOpenParent(): string | null {
  return openParentID;
}

export function getForwardListFocus(): string | null {
  return childID;
}

export function subscribeForwardListFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
