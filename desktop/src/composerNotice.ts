/** Calm failure note when a send puts the draft back. */

const failed = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function noteComposerSendFailure(key: string) {
  failed.add(key);
  emit();
}

export function clearComposerSendFailure(key: string) {
  if (!failed.delete(key)) return;
  emit();
}

export function composerSendFailed(key: string): boolean {
  return failed.has(key);
}

export function subscribeComposerSendFailure(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
