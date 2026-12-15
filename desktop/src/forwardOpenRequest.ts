type ForwardOpenRequest = { parentID: string; sourceIDs: string[] };

let request: ForwardOpenRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function requestForwardOpen(parentID: string, sourceIDs: string[]) {
  request = { parentID, sourceIDs: [...sourceIDs] };
  emit();
}

export function consumeForwardOpen(parentID: string): string[] | null {
  if (!request || request.parentID !== parentID) return null;
  const ids = request.sourceIDs;
  request = null;
  emit();
  return ids;
}

export function getForwardOpenRequest(): ForwardOpenRequest | null {
  return request;
}

export function subscribeForwardOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
