import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { jsonResponse } from "./register.ts";
import { normalizeEmail } from "./channel.ts";
import type { DeviceStore } from "./apns.ts";
import {
  broadcastNotificationDismiss,
  decodeApnsPrivateKey,
  dismissApnsPayload,
  sendIosBackgroundPushes,
  type IosApnsCredentials,
} from "./iosPush.ts";

export type NotificationDismissDeps = {
  verifyUser(token: string): Promise<{ email: string }>;
  nowMs(): number;
  config: { hmacSecret: string; store: DeviceStore } | null;
  apns: IosApnsCredentials | null;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  log?: (message: string) => void;
};

function readThreadId(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (text.startsWith("thread:")) return text.slice("thread:".length).trim();
  return text;
}

function readUnreadCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.floor(value));
}

/** POST `{ email, threadId, unreadCount? }` with the user's Google token. */
export async function handleNotificationDismiss(request: Request, deps: NotificationDismissDeps): Promise<Response> {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  try {
    const accessToken = bearer(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "relay is not configured");
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const payload = body as { email?: unknown; threadId?: unknown; unreadCount?: unknown } | null;
    const threadId = readThreadId(payload?.threadId);
    if (!threadId) throw new RelayError(400, "missing thread id");
    const { email } = await deps.verifyUser(accessToken);
    const verified = normalizeEmail(email);
    if (typeof payload?.email === "string" && payload.email.trim() && normalizeEmail(payload.email) !== verified) {
      throw new RelayError(403, "email does not match the signed-in account");
    }
    const unreadCount = readUnreadCount(payload?.unreadCount);
    await broadcastNotificationDismiss(deps.fetch, deps.config.store, deps.config.hmacSecret, verified, threadId, unreadCount);
    if (!deps.apns) {
      return jsonResponse(200, { ok: true, apnsSkipped: true });
    }
    try {
      const result = await sendIosBackgroundPushes({
        fetch: deps.fetch,
        store: deps.config.store,
        email: verified,
        credentials: { ...deps.apns, privateKey: decodeApnsPrivateKey(deps.apns.privateKey) },
        payload: dismissApnsPayload(threadId, unreadCount),
        nowMs: deps.nowMs(),
        log: deps.log,
      });
      return jsonResponse(200, { ok: true, apnsSent: result.sent, apnsRemoved: result.removed });
    } catch (error) {
      const message = error instanceof Error ? error.message : "apple push failed";
      deps.log?.(`notification dismiss apple push skipped: ${message}`);
      return jsonResponse(200, { ok: true, apnsSkipped: true });
    }
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`notification dismiss failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    const message = error instanceof Error ? error.message : "internal error";
    if (/Realtime broadcast failed|could not reach Realtime/i.test(message)) {
      deps.log?.(`notification dismiss failed: ${message}`);
      return jsonResponse(502, { error: "could not reach Realtime" });
    }
    deps.log?.("notification dismiss failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}
