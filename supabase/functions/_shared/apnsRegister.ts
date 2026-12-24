import { channelId, normalizeEmail } from "./channel.ts";
import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { jsonResponse } from "./register.ts";
import { deviceRegisterUnchanged, isDeviceToken, readDevice, upsertDevice, type DeviceStore } from "./apns.ts";
import { deletePushDevice, isPushDeviceToken, upsertPushDevice } from "./iosPush.ts";

export type ApnsRegisterDeps = {
  verifyUser(token: string): Promise<{ email: string }>;
  nowMs(): number;
  config: { hmacSecret: string; store: DeviceStore } | null;
  /** Service-role store for iOS `push_devices`. Mac register still needs `config`. */
  store?: DeviceStore | null;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  log?: (message: string) => void;
};

function iosPayload(body: unknown): {
  email?: unknown;
  deviceToken?: unknown;
  platform?: unknown;
  bundleId?: unknown;
  sandbox?: unknown;
  unregister?: unknown;
} | null {
  if (!body || typeof body !== "object") return null;
  const payload = body as { deviceToken?: unknown };
  if (typeof payload.deviceToken === "string") return body as ReturnType<typeof iosPayload>;
  return null;
}

async function handleIosRegister(request: Request, deps: ApnsRegisterDeps, body: unknown): Promise<Response> {
  const accessToken = bearer(request.headers.get("authorization"));
  const store = deps.store ?? deps.config?.store ?? null;
  if (!store) throw new RelayError(500, "push relay is not configured");
  const payload = (body ?? {}) as {
    email?: unknown;
    deviceToken?: unknown;
    platform?: unknown;
    bundleId?: unknown;
    sandbox?: unknown;
    unregister?: unknown;
  };
  const deviceToken = typeof payload.deviceToken === "string" ? payload.deviceToken.trim() : "";
  if (!deviceToken || !isPushDeviceToken(deviceToken)) throw new RelayError(400, "missing device token");
  const { email } = await deps.verifyUser(accessToken);
  const verified = normalizeEmail(email);
  if (typeof payload.email === "string" && payload.email.trim() && normalizeEmail(payload.email) !== verified) {
    throw new RelayError(403, "email does not match the signed-in account");
  }
  const unregister = request.method === "DELETE" || payload.unregister === true;
  if (unregister) {
    await deletePushDevice(deps.fetch, store, verified, deviceToken);
    return jsonResponse(200, { ok: true, unregistered: true });
  }
  if (request.method !== "POST") throw new RelayError(405, "method not allowed");
  const platform = typeof payload.platform === "string" && payload.platform.trim() ? payload.platform.trim() : "ios";
  await upsertPushDevice(deps.fetch, store, {
    email: verified,
    deviceToken,
    platform,
    bundleId: typeof payload.bundleId === "string" ? payload.bundleId : undefined,
    sandbox: payload.sandbox === true,
    updatedAt: new Date(deps.nowMs()).toISOString(),
  });
  return jsonResponse(200, { ok: true });
}

/** POST `{ token }` with the user's Google token. Remembers the device on that mailbox's channel and refreshes last-seen. */
export async function handleApnsRegister(request: Request, deps: ApnsRegisterDeps): Promise<Response> {
  try {
    let body: unknown = null;
    if (request.method !== "GET" && request.method !== "HEAD") {
      try {
        body = await request.json();
      } catch {
        body = null;
      }
    }
    const ios = iosPayload(body);
    if (ios || request.method === "DELETE") {
      if (request.method !== "POST" && request.method !== "DELETE") return jsonResponse(405, { error: "method not allowed" });
      return await handleIosRegister(request, deps, body);
    }
    if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
    const accessToken = bearer(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "apple push is not configured");
    const payload = body as { token?: unknown; quiet?: unknown; refreshToken?: unknown; historyId?: unknown; skipLabels?: unknown } | null;
    const token = payload?.token;
    if (typeof token !== "string" || !isDeviceToken(token)) throw new RelayError(400, "missing device token");
    const { email } = await deps.verifyUser(accessToken);
    const channel = await channelId(email, deps.config.hmacSecret);
    // Quit marks the Mac quiet immediately. A fresh check-in means the open app is already notifying itself.
    const seenAt = payload?.quiet === true ? new Date(0).toISOString() : new Date(deps.nowMs()).toISOString();
    const refreshToken = typeof payload?.refreshToken === "string" ? payload.refreshToken : undefined;
    const historyId = typeof payload?.historyId === "string" ? payload.historyId : undefined;
    const skipLabels = Array.isArray(payload?.skipLabels)
      ? payload.skipLabels.filter((item): item is string => typeof item === "string")
      : undefined;
    const existing = await readDevice(deps.fetch, deps.config.store, token);
    if (
      existing &&
      deviceRegisterUnchanged(existing, { channel, seenAt, refreshToken, historyId, skipLabels }, deps.nowMs())
    ) {
      return jsonResponse(200, { ok: true, unchanged: true });
    }
    await upsertDevice(deps.fetch, deps.config.store, {
      token,
      channel,
      seenAt,
      refreshToken,
      historyId,
      skipLabels,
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
