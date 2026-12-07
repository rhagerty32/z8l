import { app, Notification, nativeImage, type NativeImage } from "electron";

export type DesktopNotificationPayload = {
  title: string;
  subtitle?: string;
  body: string;
  /** PNG data URL for a sender avatar. On macOS this is an UNNotification attachment. */
  iconDataURL?: string;
  conversationID?: string;
};

export type NotificationShowResult = {
  ok: boolean;
  reason?: "unsupported" | "invalid" | "denied" | "failed";
  detail?: string;
};

export type NotificationAccess = {
  supported: boolean;
  detail?: string;
};

/** Keep native Notification objects alive; GC would dismiss them before macOS delivers. */
const live = new Set<Notification>();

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
    return { supported: false, detail: "Desktop notifications are not supported on this system." };
  }
  const probe = new Notification({ title: "z8l", body: "Ready", silent: true });
  live.add(probe);
  probe.on("failed", (_event, error) => {
    console.warn("[z8l:notify] prime failed:", error);
  });
  return { supported: true };
}

export function notificationAccess(): NotificationAccess {
  if (!Notification.isSupported()) {
    return { supported: false, detail: "Desktop notifications are not supported on this system." };
  }
  return { supported: true };
}

function postNotification(
  payload: DesktopNotificationPayload,
  useIcon: boolean,
): Promise<NotificationShowResult> {
  const title = payload.title.trim() || "z8l";
  const body = payload.body.trim() || "New message";
  const senderIcon = useIcon ? extraIcon(payload.iconDataURL) : undefined;
  const conversationID = payload.conversationID?.trim() ?? "";
  const notification = new Notification({
    title,
    ...(payload.subtitle?.trim() ? { subtitle: payload.subtitle.trim() } : {}),
    body,
    silent: false,
    ...(conversationID ? { id: mailNotificationID(conversationID) } : {}),
    ...(senderIcon ? { icon: senderIcon } : {}),
  });
  live.add(notification);
  const drop = () => live.delete(notification);

  notification.on("click", () => {
    log("click", { title });
    drop();
    deliverConversationOpen(conversationID, "electron-click");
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
