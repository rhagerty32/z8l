/** Cross-device mail notification id. Matches z8l-ios: `thread:<gmail thread id>`. */
export function threadNotificationKey(threadId: string): string | null {
  let id = threadId.trim();
  if (id.startsWith("thread:")) id = id.slice("thread:".length).trim();
  if (!id) return null;
  const cut = id.lastIndexOf(":");
  if (cut > 0 && id.slice(0, cut).includes("@")) id = id.slice(cut + 1).trim();
  return id ? `thread:${id}` : null;
}

export function threadIdFromNotificationKey(key: string): string | null {
  const parsed = threadNotificationKey(key);
  return parsed ? parsed.slice("thread:".length) : null;
}

export type ClosableNotification = { close(): void };

/** Live macOS banners keyed by `thread:<threadId>`. A new banner for the same thread closes the old one. */
export class ThreadNotificationTracker<T extends ClosableNotification> {
  private readonly byThread = new Map<string, T>();

  track(threadId: string, notification: T): string | null {
    const key = threadNotificationKey(threadId);
    if (!key) return null;
    const previous = this.byThread.get(key);
    if (previous && previous !== notification) {
      try {
        previous.close();
      } catch {
        /* already gone */
      }
    }
    this.byThread.set(key, notification);
    return key;
  }

  close(threadId: string): boolean {
    const key = threadNotificationKey(threadId);
    if (!key) return false;
    const notification = this.byThread.get(key);
    if (!notification) return false;
    this.byThread.delete(key);
    try {
      notification.close();
    } catch {
      /* already gone */
    }
    return true;
  }

  forget(threadId: string, notification: T): void {
    const key = threadNotificationKey(threadId);
    if (!key) return;
    if (this.byThread.get(key) === notification) this.byThread.delete(key);
  }

  has(threadId: string): boolean {
    const key = threadNotificationKey(threadId);
    return key != null && this.byThread.has(key);
  }

  threadIds(): string[] {
    return [...this.byThread.keys()].map((key) => key.slice("thread:".length));
  }

  /** Close banners whose thread is no longer unread in Inbox. */
  closeRead(unreadThreadIds: ReadonlySet<string>): string[] {
    const closed: string[] = [];
    for (const threadId of this.threadIds()) {
      if (unreadThreadIds.has(threadId)) continue;
      if (this.close(threadId)) closed.push(threadId);
    }
    return closed;
  }

  clear(): void {
    for (const threadId of this.threadIds()) this.close(threadId);
  }
}

export type NotificationDismissEvent = { threadId: string; unreadCount?: number };

export function parseNotificationDismiss(payload: unknown): NotificationDismissEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { type?: unknown; threadId?: unknown; unreadCount?: unknown };
  if (body.type != null && body.type !== "notification-dismiss") return null;
  const threadId = typeof body.threadId === "string" ? threadIdFromNotificationKey(body.threadId) : null;
  if (!threadId) return null;
  const unreadCount =
    typeof body.unreadCount === "number" && Number.isFinite(body.unreadCount) ? Math.max(0, Math.floor(body.unreadCount)) : undefined;
  return unreadCount === undefined ? { threadId } : { threadId, unreadCount };
}

export class DismissDeduper {
  private readonly last = new Map<string, number>();

  constructor(
    private readonly windowMs = 2_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  shouldSend(threadId: string): boolean {
    const id = threadIdFromNotificationKey(threadId);
    if (!id) return false;
    const at = this.now();
    const previous = this.last.get(id);
    if (previous !== undefined && at - previous < this.windowMs) return false;
    this.last.set(id, at);
    return true;
  }
}

export type IncomingDismissResult = {
  threadId: string;
  closed: boolean;
  unreadCount?: number;
};

/** Close the tracked banner for an incoming dismiss. Badge updates stay with the caller. */
export function applyIncomingNotificationDismiss<T extends ClosableNotification>(
  tracker: ThreadNotificationTracker<T>,
  payload: unknown,
): IncomingDismissResult | null {
  const event = parseNotificationDismiss(payload);
  if (!event) return null;
  return { threadId: event.threadId, closed: tracker.close(event.threadId), unreadCount: event.unreadCount };
}

export type MailNotificationClickDeps = {
  threadId: string;
  unread: boolean;
  unreadCount: number;
  focusAndOpen(): void;
  markRead(): void | Promise<void>;
  closeLocal(threadId: string): void;
  dismissRemote(payload: { threadId: string; unreadCount: number }): void | Promise<void>;
};

/** Clicking a Mac mail banner focuses the thread, marks it read, and tells other devices. */
export async function handleMailNotificationClick(deps: MailNotificationClickDeps): Promise<void> {
  deps.focusAndOpen();
  deps.closeLocal(deps.threadId);
  if (deps.unread) await deps.markRead();
  await deps.dismissRemote({ threadId: deps.threadId, unreadCount: deps.unreadCount });
}
