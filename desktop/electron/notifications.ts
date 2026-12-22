import { app, Notification, nativeImage, type NativeImage } from "electron";
import { ThreadNotificationTracker, threadNotificationKey } from "./notificationTrack.js";

export type DesktopNotificationPayload = {
  title: string;
  subtitle?: string;
  body: string;
  /** PNG data URL for a sender avatar. On macOS this is an UNNotification attachment. */
  iconDataURL?: string;
  conversationID?: string;
  /** Gmail thread id. Tracked as `thread:<threadId>` so another device can dismiss this banner. */
  gmailThreadID?: string;
};

export type NotificationShowResult = {
  ok: boolean;
  reason?: "unsupported" | "invalid" | "denied" | "failed";
  detail?: string;
};

export type NotificationAccess = {
  supported: boolean;
  permission: "granted" | "denied" | "default";
  detail?: string;
};

/** Keep native Notification objects alive; GC would dismiss them before macOS delivers. */
const live = new Set<Notification>();
/** Mail banners still on screen, keyed by conversation id, so a read thread can dismiss its banner. */
const byConversation = new Map<string, Notification>();
/** Same banners keyed by `thread:<gmail thread id>`, matching the iOS dismiss contract. */
const byThread = new ThreadNotificationTracker<Notification>();
const threadByNotification = new WeakMap<Notification, string>();

function extraIcon(dataURL: string | undefined): NativeImage | undefined {
  if (!dataURL?.startsWith("data:image/")) return undefined;
  const image = nativeImage.createFromDataURL(dataURL);
  return image.isEmpty() ? undefined : image;
}

/** `z8l.mail.<conversationID>` is the banner id, so a click can open that thread after a relaunch. */
export function mailNotificationID(conversationID: string): string {
  return `z8l.mail.${conversationID.trim()}`;
}

type OpenHandler = (raw: string, source: string) => void;
let openHandler: OpenHandler | null = null;
/** Clicks that came in before main.ts wired the router (a cold launch from a banner). */
const early: { raw: string; source: string }[] = [];

/** main.ts routes every banner click through one NotificationOpenRouter. See notificationOpenRouter.ts. */
export function setNotificationOpenHandler(handler: OpenHandler) {
  openHandler = handler;
  for (const item of early.splice(0)) handler(item.raw, item.source);
}

/** A banner was clicked. `raw` is a conversation id, a banner id, or `thread:[account:]<gmail id>`. */
export function deliverConversationOpen(raw: string, source = "click"): void {
  const text = raw.trim();
  if (!openHandler) {
    early.push({ raw: text, source });
    return;
  }
  openHandler(text, source);
}

function log(message: string, extra?: Record<string, unknown>) {
  if (extra) console.log(`[z8l:notify] ${message}`, extra);
  else console.log(`[z8l:notify] ${message}`);
}

function mapFailure(error: string | undefined): NotificationShowResult {
  const text = error?.trim() || "The system could not display the notification.";
  const denied =
    /not allowed|not authorized|denied|UNErrorDomain error 1|must be signed|code.?sign/i.test(text);
  return {
    ok: false,
    reason: denied ? "denied" : "failed",
    detail: denied
      ? "macOS blocked the banner. In System Settings → Notifications, choose z8l, turn Allow Notifications on, and set alerts to Banners. Quit z8l completely and reopen it."
      : text,
  };
}

let knownPermission: NotificationAccess["permission"] = "default";

/**
 * Electron 42+ creates UNUserNotificationCenter on first `new Notification()`, which
 * requests authorization and installs a delegate that presents banners while focused.
 * Call once from app.whenReady so the OS prompt is not racing the first mail banner.
 */
export function primeNotificationCenter(): NotificationAccess {
  const supported = Notification.isSupported();
  log("prime", {
    supported,
    platform: process.platform,
    name: app.getName(),
    exe: app.getPath("exe"),
  });
  if (!supported) {
    knownPermission = "denied";
    return {
      supported: false,
      permission: "denied",
      detail: "Desktop notifications are not supported on this system.",
    };
  }
  const probe = new Notification({ title: "z8l", body: "Ready", silent: true });
  live.add(probe);
  probe.on("failed", (_event, error) => {
    console.warn("[z8l:notify] prime failed:", error);
  });
  return { supported: true, permission: knownPermission };
}

export function notificationAccess(): NotificationAccess {
  if (!Notification.isSupported()) {
    return { supported: false, permission: "denied", detail: "Desktop notifications are not supported on this system." };
  }
  return { supported: true, permission: knownPermission };
}

/**
 * Ask the OS for notification permission. Electron 42's UNUserNotificationCenter prompt
 * runs when a Notification is shown, not when the constructor runs.
 */
export function requestNotificationPermission(): Promise<NotificationAccess> {
  if (!Notification.isSupported()) {
    knownPermission = "denied";
    return Promise.resolve({
      supported: false,
      permission: "denied",
      detail: "Desktop notifications are not supported on this system.",
    });
  }
  if (knownPermission === "granted") {
    return Promise.resolve({ supported: true, permission: "granted" });
  }
  const probe = new Notification({
    title: "z8l",
    body: "Notifications are on.",
    silent: true,
  });
  live.add(probe);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (access: NotificationAccess) => {
      if (settled) return;
      settled = true;
      try {
        probe.close();
      } catch {
        /* already dismissed */
      }
      live.delete(probe);
      resolve(access);
    };
    probe.once("show", () => {
      log("permission granted");
      knownPermission = "granted";
      finish({ supported: true, permission: "granted" });
    });
    probe.once("failed", (_event, error) => {
      const mapped = mapFailure(error);
      log("permission failed", { detail: mapped.detail });
      knownPermission = mapped.reason === "denied" ? "denied" : "default";
      finish({
        supported: true,
        permission: knownPermission,
        detail: mapped.detail,
      });
    });
    probe.show();
    setTimeout(() => {
      finish({
        supported: true,
        permission: "default",
        detail:
          "macOS did not finish the permission prompt. Allow z8l in System Settings → Notifications, then try again.",
      });
    }, 20000);
  });
}

function postNotification(
  payload: DesktopNotificationPayload,
  useIcon: boolean,
): Promise<NotificationShowResult> {
  const title = payload.title.trim() || "z8l";
  const body = payload.body.trim() || "New message";
  const senderIcon = useIcon ? extraIcon(payload.iconDataURL) : undefined;
  const conversationID = payload.conversationID?.trim() ?? "";
  const gmailThreadID = payload.gmailThreadID?.trim() ?? "";
  const notification = new Notification({
    title,
    ...(payload.subtitle?.trim() ? { subtitle: payload.subtitle.trim() } : {}),
    body,
    silent: false,
    ...(conversationID ? { id: mailNotificationID(conversationID) } : {}),
    ...(senderIcon ? { icon: senderIcon } : {}),
  });
  live.add(notification);
  if (conversationID) byConversation.set(conversationID, notification);
  if (gmailThreadID) {
    byThread.track(gmailThreadID, notification);
    threadByNotification.set(notification, gmailThreadID);
  }
  const drop = () => {
    live.delete(notification);
    if (conversationID && byConversation.get(conversationID) === notification) {
      byConversation.delete(conversationID);
    }
    const threadId = threadByNotification.get(notification);
    if (threadId) byThread.forget(threadId, notification);
  };

  notification.on("click", () => {
    log("click", { title });
    drop();
    deliverConversationOpen(conversationID, "electron-click");
    if (gmailThreadID) notifyMailClick?.(gmailThreadID, conversationID);
  });
  notification.on("close", () => {
    log("close", { title });
    drop();
  });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: NotificationShowResult) => {
      if (settled) return;
      settled = true;
      if (!result.ok) drop();
      resolve(result);
    };
    notification.once("show", () => {
      log("show", { title });
      finish({ ok: true });
    });
    notification.once("failed", (_event, error) => {
      console.warn("[z8l:notify] failed:", error);
      finish(mapFailure(error));
    });
    log("calling show()", { title, body: body.slice(0, 80), hasIcon: Boolean(senderIcon) });
    notification.show();
    setTimeout(() => {
      finish({
        ok: false,
        reason: "failed",
        detail:
          "macOS did not display a banner. Allow z8l in System Settings → Notifications (Banners), then quit and reopen z8l. If z8l is missing from that list, the previous run used a different bundle id — restart from npm run dev so the wrapper app is used.",
      });
    }, 20000);
  });
}

export async function showDesktopNotification(
  payload: DesktopNotificationPayload,
): Promise<NotificationShowResult> {
  if (!Notification.isSupported()) {
    log("unsupported");
    return {
      ok: false,
      reason: "unsupported",
      detail: "Desktop notifications are not supported on this system.",
    };
  }
  const first = await postNotification(payload, true);
  if (
    first.ok ||
    !payload.iconDataURL ||
    process.platform !== "darwin" ||
    first.reason === "denied"
  ) {
    return first;
  }
  log("retry without icon");
  return postNotification(payload, false);
}

function closeNotification(notification: Notification) {
  try {
    notification.close();
  } catch {
    /* already gone */
  }
}

type MailClickHandler = (threadId: string, conversationID: string) => void;
let notifyMailClick: MailClickHandler | null = null;

/** main.ts marks the thread read and broadcasts dismiss when a mail banner is clicked. */
export function setMailNotificationClickHandler(handler: MailClickHandler | null) {
  notifyMailClick = handler;
}

/** Close the tracked banner for `thread:<threadId>`. */
export function dismissThreadNotification(threadId: string): boolean {
  const key = threadNotificationKey(threadId);
  if (!key) return false;
  return byThread.close(key);
}

export function trackedMailThreadIDs(): string[] {
  return byThread.threadIds();
}

/** Close banners whose Gmail thread is no longer unread in Inbox. */
export function closeReadMailNotifications(unreadThreadIds: ReadonlySet<string>): string[] {
  return byThread.closeRead(unreadThreadIds);
}

/** Dismiss the on-screen banner for each conversation. Notification Center removal is separate. */
export function dismissMailNotifications(conversationIDs: readonly string[]) {
  const wanted = new Set(conversationIDs);
  for (const [id, notification] of byConversation) {
    if (!wanted.has(id)) continue;
    closeNotification(notification);
    byConversation.delete(id);
    live.delete(notification);
    const threadId = threadByNotification.get(notification);
    if (threadId) byThread.forget(threadId, notification);
  }
  for (const id of conversationIDs) dismissThreadNotification(id);
}

/** Dismiss every mail banner this process still holds. Snooze reminders are not in this set. */
export function dismissAllMailNotifications() {
  for (const notification of live) closeNotification(notification);
  live.clear();
  byConversation.clear();
  byThread.clear();
}
