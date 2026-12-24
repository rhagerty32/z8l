import { normalizeEmail, channelId, topicFor } from "./channel.ts";
import { normalizePem, signApnsJwt, type ApnsCredentials, type DeviceStore } from "./apns.ts";
import type { FetchLike } from "./google.ts";

export const IOS_BUNDLE_ID = "email.z8l";
export const APNS_PRODUCTION_HOST = "https://api.push.apple.com";
export const APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com";

export type PushDevice = {
  email: string;
  deviceToken: string;
  platform: string;
  bundleId: string;
  sandbox: boolean;
};

export type IosApnsCredentials = ApnsCredentials & { useSandbox: boolean };

export function isPushDeviceToken(token: string): boolean {
  return /^[0-9a-f]{32,200}$/i.test(token.trim());
}

/** Apple's .p8 PEM, the same PEM with escaped newlines, or a base64 encoding of that PEM. */
export function decodeApnsPrivateKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes("BEGIN")) return normalizePem(trimmed);
  try {
    const decoded = atob(trimmed.replace(/\s+/g, ""));
    if (decoded.includes("BEGIN")) return normalizePem(decoded);
  } catch {
    /* not base64 PEM */
  }
  return normalizePem(trimmed);
}

export function apnsHost(sandbox: boolean): string {
  return sandbox ? APNS_SANDBOX_HOST : APNS_PRODUCTION_HOST;
}

export function dismissApnsPayload(threadId: string, unreadCount?: number): Record<string, unknown> {
  const aps: Record<string, unknown> = { "content-available": 1 };
  if (typeof unreadCount === "number" && Number.isFinite(unreadCount)) aps.badge = unreadCount;
  return { aps, type: "notification-dismiss", threadId };
}

export function gmailSyncApnsPayload(): Record<string, unknown> {
  return { aps: { "content-available": 1 }, type: "gmail-sync" };
}

export function dismissBroadcastPayload(threadId: string, unreadCount?: number): Record<string, unknown> {
  return {
    type: "notification-dismiss",
    threadId,
    ...(typeof unreadCount === "number" && Number.isFinite(unreadCount) ? { unreadCount } : {}),
  };
}

export function staleApnsToken(status: number, reason: string): boolean {
  if (status === 410) return true;
  return reason === "BadDeviceToken" || reason === "Unregistered";
}

function serviceHeaders(serviceKey: string, extra?: Record<string, string>): Record<string, string> {
  return { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json", ...extra };
}

function restUrl(store: DeviceStore, query: string): string {
  return `${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/push_devices${query}`;
}

const PUSH_DEVICE_STALE_MS = 24 * 60 * 60 * 1000;

export async function upsertPushDevice(
  fetch: FetchLike,
  store: DeviceStore,
  device: { email: string; deviceToken: string; platform?: string; bundleId?: string; sandbox?: boolean; updatedAt: string },
): Promise<void> {
  const row = {
    email: normalizeEmail(device.email),
    device_token: device.deviceToken.trim(),
    platform: (device.platform ?? "ios").trim() || "ios",
    bundle_id: device.bundleId?.trim() || null,
    sandbox: device.sandbox === true,
    updated_at: device.updatedAt,
  };
  const existing = await fetch(
    restUrl(
      store,
      `?email=eq.${encodeURIComponent(row.email)}&device_token=eq.${encodeURIComponent(row.device_token)}&select=platform,bundle_id,sandbox,updated_at`,
    ),
    { headers: serviceHeaders(store.serviceKey) },
  );
  if (existing.ok) {
    try {
      const found = (await existing.json()) as Array<{ platform?: unknown; bundle_id?: unknown; sandbox?: unknown; updated_at?: unknown }>;
      const prev = found[0];
      const seen = typeof prev?.updated_at === "string" ? Date.parse(prev.updated_at) : NaN;
      const fresh = Number.isFinite(seen) && Date.parse(device.updatedAt) - seen < PUSH_DEVICE_STALE_MS;
      if (
        prev &&
        prev.platform === row.platform &&
        (prev.bundle_id ?? null) === row.bundle_id &&
        Boolean(prev.sandbox) === row.sandbox &&
        fresh
      ) {
        return;
      }
    } catch {
      /* write the row */
    }
  }
  const response = await fetch(restUrl(store, "?on_conflict=email,device_token"), {
    method: "POST",
    headers: serviceHeaders(store.serviceKey, { prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify(row),
  });
  if (!response.ok) throw new Error(`push device upsert failed (${response.status})`);
}

export async function deletePushDevice(fetch: FetchLike, store: DeviceStore, email: string, deviceToken: string): Promise<void> {
  const response = await fetch(
    restUrl(store, `?email=eq.${encodeURIComponent(normalizeEmail(email))}&device_token=eq.${encodeURIComponent(deviceToken.trim())}`),
    { method: "DELETE", headers: serviceHeaders(store.serviceKey, { prefer: "return=minimal" }) },
  );
  if (!response.ok) throw new Error(`push device delete failed (${response.status})`);
}

export async function deletePushDeviceToken(fetch: FetchLike, store: DeviceStore, deviceToken: string): Promise<void> {
  const response = await fetch(restUrl(store, `?device_token=eq.${encodeURIComponent(deviceToken.trim())}`), {
    method: "DELETE",
    headers: serviceHeaders(store.serviceKey, { prefer: "return=minimal" }),
  });
  if (!response.ok) throw new Error(`push device delete failed (${response.status})`);
}

export async function listPushDevices(fetch: FetchLike, store: DeviceStore, email: string): Promise<PushDevice[]> {
  const response = await fetch(
    restUrl(
      store,
      `?email=eq.${encodeURIComponent(normalizeEmail(email))}&select=email,device_token,platform,bundle_id,sandbox`,
    ),
    { headers: serviceHeaders(store.serviceKey) },
  );
  if (!response.ok) throw new Error(`push device lookup failed (${response.status})`);
  const rows = (await response.json()) as Array<{
    email?: unknown;
    device_token?: unknown;
    platform?: unknown;
    bundle_id?: unknown;
    sandbox?: unknown;
  }>;
  return rows.flatMap((row) => {
    if (typeof row.device_token !== "string" || !isPushDeviceToken(row.device_token)) return [];
    const platform = typeof row.platform === "string" && row.platform.trim() ? row.platform.trim() : "ios";
    return [{
      email: typeof row.email === "string" ? row.email : normalizeEmail(email),
      deviceToken: row.device_token,
      platform,
      bundleId: typeof row.bundle_id === "string" ? row.bundle_id : "",
      sandbox: row.sandbox === true,
    }];
  });
}

export async function sendBackgroundApns(
  fetch: FetchLike,
  request: { token: string; jwt: string; bundleId: string; sandbox: boolean; payload: Record<string, unknown> },
): Promise<{ status: number; reason: string }> {
  const response = await fetch(`${apnsHost(request.sandbox)}/3/device/${request.token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${request.jwt}`,
      "apns-topic": request.bundleId,
      "apns-push-type": "background",
      "apns-priority": "5",
      "content-type": "application/json",
    },
    body: JSON.stringify(request.payload),
  });
  let reason = "";
  try {
    const body = (await response.json()) as { reason?: unknown };
    if (typeof body?.reason === "string") reason = body.reason;
  } catch {
    reason = "";
  }
  return { status: response.status, reason };
}

export function topicForDevice(device: PushDevice, fallbackBundleId: string): string {
  return device.bundleId.trim() || fallbackBundleId || IOS_BUNDLE_ID;
}

export async function sendIosBackgroundPushes(options: {
  fetch: FetchLike;
  store: DeviceStore;
  email: string;
  credentials: IosApnsCredentials;
  payload: Record<string, unknown>;
  nowMs: number;
  log?: (message: string) => void;
}): Promise<{ sent: number; removed: number }> {
  const devices = (await listPushDevices(options.fetch, options.store, options.email)).filter((device) => device.platform === "ios");
  if (devices.length === 0) return { sent: 0, removed: 0 };
  const jwt = await signApnsJwt(
    { ...options.credentials, privateKey: decodeApnsPrivateKey(options.credentials.privateKey) },
    Math.floor(options.nowMs / 1000),
  );
  let sent = 0;
  let removed = 0;
  for (const device of devices) {
    const sandbox = device.sandbox || options.credentials.useSandbox;
    const bundleId = topicForDevice(device, options.credentials.bundleId);
    try {
      const result = await sendBackgroundApns(options.fetch, {
        token: device.deviceToken,
        jwt,
        bundleId,
        sandbox,
        payload: options.payload,
      });
      if (staleApnsToken(result.status, result.reason)) {
        await deletePushDevice(options.fetch, options.store, device.email, device.deviceToken);
        removed += 1;
        continue;
      }
      if (result.status !== 200) options.log?.(`ios push answered ${result.status}${result.reason ? ` ${result.reason}` : ""}`);
      else sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "ios push failed";
      options.log?.(`ios push skipped: ${message}`);
    }
  }
  return { sent, removed };
}

export async function broadcastNotificationDismiss(
  fetch: FetchLike,
  store: DeviceStore,
  hmacSecret: string,
  email: string,
  threadId: string,
  unreadCount?: number,
): Promise<void> {
  const channel = await channelId(email, hmacSecret);
  const response = await fetch(`${store.supabaseUrl.replace(/\/+$/, "")}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: serviceHeaders(store.serviceKey),
    body: JSON.stringify({
      messages: [{
        topic: topicFor(channel),
        event: "notification-dismiss",
        payload: dismissBroadcastPayload(threadId, unreadCount),
        private: true,
      }],
    }),
  });
  if (!response.ok) throw new Error(`Realtime broadcast failed (${response.status})`);
}

export async function wakeIosForGmail(options: {
  fetch: FetchLike;
  store: DeviceStore;
  email: string;
  credentials: IosApnsCredentials | null;
  nowMs: number;
  log?: (message: string) => void;
}): Promise<void> {
  if (!options.credentials) return;
  await sendIosBackgroundPushes({
    fetch: options.fetch,
    store: options.store,
    email: options.email,
    credentials: options.credentials,
    payload: gmailSyncApnsPayload(),
    nowMs: options.nowMs,
    log: options.log,
  });
}
