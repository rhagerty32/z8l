import { channelId } from "./channel.ts";
import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { jsonResponse } from "./register.ts";
import { isDeviceToken, upsertDevice, type DeviceStore } from "./apns.ts";

export type ApnsRegisterDeps = {
  verifyUser(token: string): Promise<{ email: string }>;
  nowMs(): number;
  config: { hmacSecret: string; store: DeviceStore } | null;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  log?: (message: string) => void;
};

/** POST `{ token }` with the user's Google token. Remembers the device on that mailbox's channel and refreshes last-seen. */
export async function handleApnsRegister(request: Request, deps: ApnsRegisterDeps): Promise<Response> {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  try {
    const accessToken = bearer(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "apple push is not configured");
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const payload = body as { token?: unknown; quiet?: unknown; refreshToken?: unknown; historyId?: unknown; skipLabels?: unknown } | null;
    const token = payload?.token;
    if (typeof token !== "string" || !isDeviceToken(token)) throw new RelayError(400, "missing device token");
    const { email } = await deps.verifyUser(accessToken);
    const channel = await channelId(email, deps.config.hmacSecret);
    // Quit marks the Mac quiet immediately. A fresh check-in means the open app is already notifying itself.
    const seenAt = payload?.quiet === true ? new Date(0).toISOString() : new Date(deps.nowMs()).toISOString();
    await upsertDevice(deps.fetch, deps.config.store, {
      token,
      channel,
      seenAt,
      refreshToken: typeof payload?.refreshToken === "string" ? payload.refreshToken : undefined,
      historyId: typeof payload?.historyId === "string" ? payload.historyId : undefined,
      skipLabels: Array.isArray(payload?.skipLabels)
        ? payload.skipLabels.filter((item): item is string => typeof item === "string")
        : undefined,
    });
    return jsonResponse(200, { ok: true });
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`apns register failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("apns register failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}
