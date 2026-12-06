/** How long a quit-time notification click may wait for the app to launch. */
export const PENDING_OPEN_MAX_AGE_MS = 2 * 60 * 1000;

export function pendingOpenRecord(conversationID: string, now = Date.now()): { conversationID: string; at: number } {
  return { conversationID, at: now };
}

/** The conversation a notification click asked to open, or null when the note is missing or stale. */
export function conversationIDFromPending(raw: unknown, now: number, maxAge = PENDING_OPEN_MAX_AGE_MS): string | null {
  if (!raw || typeof raw !== "object") return null;
  const id = (raw as { conversationID?: unknown }).conversationID;
  const at = (raw as { at?: unknown }).at;
  if (typeof id !== "string" || !id.trim()) return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (at > now + 5_000 || now - at > maxAge) return null;
  return id.trim();
}
