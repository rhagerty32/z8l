import { relayConfig } from "./config.js";
import { timedFetch } from "./fetchTimeout.js";
import { validAccessToken } from "./oauth.js";
import { tokenStore } from "./tokenStore.js";
import { DismissDeduper, threadIdFromNotificationKey } from "./notificationTrack.js";

const deduper = new DismissDeduper();

export type DismissRemotePayload = {
  threadId: string;
  unreadCount?: number;
};

/** Tell the relay this thread was read or dismissed. Failures stay quiet: mail still works. */
export async function postNotificationDismiss(payload: DismissRemotePayload): Promise<boolean> {
  const threadId = threadIdFromNotificationKey(payload.threadId);
  if (!threadId) return false;
  if (!deduper.shouldSend(threadId)) return false;
  const relay = relayConfig.get();
  const email = tokenStore.load()?.email?.trim() ?? "";
  if (!relay || !email) return false;
  try {
    const accessToken = await validAccessToken();
    const body: Record<string, unknown> = { email, threadId };
    if (typeof payload.unreadCount === "number" && Number.isFinite(payload.unreadCount)) {
      body.unreadCount = Math.max(0, Math.floor(payload.unreadCount));
    }
    const response = await timedFetch(`${relay.functionsUrl}/notification-dismiss`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, apikey: relay.anonKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[z8l:notify] dismiss failed: ${message}`);
    return false;
  }
}
