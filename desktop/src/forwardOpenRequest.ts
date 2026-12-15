type ForwardOpenRequest = { parentID: string; sourceIDs: string[] };

type ForwardNav = {
  open: ForwardOpenRequest | null;
  closeParentID: string | null;
};

let request: ForwardOpenRequest | null = null;
let closeParentID: string | null = null;
let snapshot: ForwardNav = { open: null, closeParentID: null };
const listeners = new Set<() => void>();

function publish() {
  snapshot = { open: request, closeParentID };
  for (const listener of listeners) listener();
}

/** Same forwarded letter, ignoring the order the ids arrived in. */
export function sameForwardSources(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, index) => id === right[index]);
}

export function requestForwardOpen(parentID: string, sourceIDs: string[]) {
  closeParentID = null;
  request = { parentID, sourceIDs: [...sourceIDs] };
  publish();
}

/** Drop a pending open or close that belongs to a different thread. */
export function retainForwardNav(parentID: string) {
  let changed = false;
  if (request && request.parentID !== parentID) {
    request = null;
    changed = true;
  }
  if (closeParentID && closeParentID !== parentID) {
    closeParentID = null;
    changed = true;
  }
  if (changed) publish();
}

/** Ask the open thread to play the subthread close animation. */
export function requestForwardClose(parentID: string) {
  if (request?.parentID === parentID) request = null;
  closeParentID = parentID;
  publish();
}

export function consumeForwardOpen(parentID: string): string[] | null {
  if (!request || request.parentID !== parentID) return null;
  const ids = request.sourceIDs;
  request = null;
  publish();
  return ids;
}

export function consumeForwardClose(parentID: string): boolean {
  if (closeParentID !== parentID) return false;
  closeParentID = null;
  publish();
  return true;
}

export function getForwardOpenRequest(): ForwardOpenRequest | null {
  return snapshot.open;
}

export function getForwardNavigation(): ForwardNav {
  return snapshot;
}

export function subscribeForwardOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
