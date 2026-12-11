/** A history entry for a thread opened from a Space list. The mouse back button walks this. */
export type SpaceThreadHistory = { z8lSpaceThread: true; id: string };

export function isSpaceThreadHistory(state: unknown): state is SpaceThreadHistory {
  if (!state || typeof state !== "object") return false;
  const entry = state as SpaceThreadHistory;
  return entry.z8lSpaceThread === true && typeof entry.id === "string" && entry.id.length > 0;
}

export function spaceThreadId(state: unknown): string | null {
  return isSpaceThreadHistory(state) ? state.id : null;
}

/** Push the first drill-in. Later thread switches replace it, so Back returns to the list once. */
export function rememberSpaceThread(id: string): void {
  if (typeof history === "undefined") return;
  const entry: SpaceThreadHistory = { z8lSpaceThread: true, id };
  if (isSpaceThreadHistory(history.state)) history.replaceState(entry, "");
  else history.pushState(entry, "");
}

export type SpaceBackResult = { kind: "ignore" } | { kind: "history" } | { kind: "overview" } | { kind: "thread"; id: string };

/**
 * Chrome, the on-screen arrow, and a mouse back button.
 * A thread entry asks history to step back; the pop that follows closes the thread.
 * A pop onto a thread entry reopens it (mouse forward).
 */
export function spaceBackResult(args: {
  gesture: "chrome" | "mouse" | "pop";
  spacesOpen: boolean;
  loopReturn: boolean;
  historyState: unknown;
}): SpaceBackResult {
  const id = spaceThreadId(args.historyState);
  if (args.gesture === "pop") {
    if (!args.spacesOpen) return { kind: "ignore" };
    if (id) return { kind: "thread", id };
    if (args.loopReturn) return { kind: "overview" };
    return { kind: "ignore" };
  }
  if (!args.spacesOpen || !args.loopReturn) return { kind: "ignore" };
  if (id) return { kind: "history" };
  return { kind: "overview" };
}
