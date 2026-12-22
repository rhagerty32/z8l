import { desktopAPI } from "./desktopApi.ts";

const DEDUPE_MS = 2_000;
const lastSent = new Map<string, number>();

export function threadNotificationKey(threadId: string): string | null {
  let id = threadId.trim();
  if (id.startsWith("thread:")) id = id.slice("thread:".length).trim();
  if (!id) return null;
  return `thread:${id}`;
}

export function resetNotificationDismissForTests(): void {
  lastSent.clear();
}

/** Close the local banner and tell other devices this thread was read or dismissed. */
export function dismissThreadAcrossDevices(
  conversation: { id: string; gmailThreadID?: string | null },
  unreadCount?: number,
  now = Date.now(),
): void {
  const threadId = conversation.gmailThreadID?.trim() ?? "";
  if (!threadId) return;
  const api = desktopAPI();
  void api?.dismissMailNotifications?.({
    conversationIDs: [conversation.id, threadId, threadNotificationKey(threadId) ?? threadId],
  });
  const previous = lastSent.get(threadId) ?? 0;
  if (now - previous < DEDUPE_MS) return;
  lastSent.set(threadId, now);
  void api?.dismissRemoteNotification?.({
    threadId,
    ...(typeof unreadCount === "number" ? { unreadCount } : {}),
  });
}

export function applyRemoteUnreadCount(unread: number | undefined, fallback: number): number {
  if (typeof unread === "number" && Number.isFinite(unread)) return Math.max(0, Math.floor(unread));
  return Math.max(0, fallback);
}
