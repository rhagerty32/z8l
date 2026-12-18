import { b64urlEncode, b64urlJson, utf8 } from "./b64.ts";
import { channelId } from "./channel.ts";
import { mailAlert, newestMailNotice, refreshGoogleAccess, type GoogleOauth } from "./gmailNotice.ts";
import type { FetchLike } from "./google.ts";

/** How long a running app may stay quiet before a remote banner is allowed. The app checks in more often than this. */
export const STALE_AFTER_MS = 2 * 60 * 1000;
const APNS_HOST = "https://api.push.apple.com";

export type ApnsCredentials = {
  keyId: string;
  teamId: string;
  privateKey: string;
  bundleId: string;
};

export type DeviceStore = {
  supabaseUrl: string;
  serviceKey: string;
};

export function isDeviceToken(token: string): boolean {
  return /^[0-9a-f]{64,200}$/i.test(token);
}

/** A Mac that checked in recently has a focused window and is already showing the mail. */
export function deviceIsQuiet(lastSeenAt: string, nowMs: number, staleMs = STALE_AFTER_MS): boolean {
  const seen = Date.parse(lastSeenAt);
  if (Number.isNaN(seen)) return true;
  return nowMs - seen >= staleMs;
}


/** Apple's .p8, or the same PEM with escaped newlines from a one-line secret. */
export function normalizePem(pem: string): string {
  return pem.trim().replace(/\\n/g, "\n");
}

function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const body = normalizePem(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const binary = atob(body);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export async function signApnsJwt(credentials: ApnsCredentials, nowSec: number): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(credentials.privateKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64urlJson({ alg: "ES256", kid: credentials.keyId });
  const claims = b64urlJson({ iss: credentials.teamId, iat: nowSec });
  const signingInput = `${header}.${claims}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(signingInput)));
  return `${signingInput}.${b64urlEncode(signature)}`;
}

function serviceHeaders(serviceKey: string, extra?: Record<string, string>): Record<string, string> {
  return { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json", ...extra };
}

export type QuietDevice = { token: string; refreshToken: string; historyId: string };

export async function upsertDevice(
  fetch: FetchLike,
  store: DeviceStore,
  device: { token: string; channel: string; seenAt: string; refreshToken?: string; historyId?: string },
): Promise<void> {
  const row: Record<string, string> = { token: device.token, channel: device.channel, last_seen_at: device.seenAt };
  if (device.refreshToken) row.refresh_token = device.refreshToken;
  if (device.historyId) row.history_id = device.historyId;
  const response = await fetch(`${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?on_conflict=token`, {
    method: "POST",
    headers: serviceHeaders(store.serviceKey, { prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify(row),
  });
  if (!response.ok) throw new Error(`device upsert failed (${response.status})`);
}

export async function staleDevices(fetch: FetchLike, store: DeviceStore, channel: string, seenBefore: string): Promise<QuietDevice[]> {
  const query = `channel=eq.${encodeURIComponent(channel)}&last_seen_at=lt.${encodeURIComponent(seenBefore)}&select=token,refresh_token,history_id`;
  const response = await fetch(`${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?${query}`, {
    headers: serviceHeaders(store.serviceKey),
  });
  if (!response.ok) throw new Error(`device lookup failed (${response.status})`);
  const rows = (await response.json()) as Array<{ token?: unknown; refresh_token?: unknown; history_id?: unknown }>;
  return rows.flatMap((row) => {
    if (typeof row.token !== "string" || !isDeviceToken(row.token)) return [];
    return [{
      token: row.token,
      refreshToken: typeof row.refresh_token === "string" ? row.refresh_token : "",
      historyId: typeof row.history_id === "string" ? row.history_id : "",
    }];
  });
}

async function rememberHistory(fetch: FetchLike, store: DeviceStore, token: string, historyId: string): Promise<void> {
  const response = await fetch(`${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?token=eq.${encodeURIComponent(token)}`, {
    method: "PATCH",
    headers: serviceHeaders(store.serviceKey, { prefer: "return=minimal" }),
    body: JSON.stringify({ history_id: historyId }),
  });
  if (!response.ok) throw new Error(`history update failed (${response.status})`);
}

export async function deleteDevice(fetch: FetchLike, store: DeviceStore, token: string): Promise<void> {
  const response = await fetch(`${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?token=eq.${encodeURIComponent(token)}`, {
    method: "DELETE",
    headers: serviceHeaders(store.serviceKey, { prefer: "return=minimal" }),
  });
  if (!response.ok) throw new Error(`device delete failed (${response.status})`);
}

/** Returns the APNs status. 410 means Apple forgot the token. */
export async function sendApns(
  fetch: FetchLike,
  request: { token: string; jwt: string; bundleId: string; payload: Record<string, unknown> },
): Promise<number> {
  const response = await fetch(`${APNS_HOST}/3/device/${request.token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${request.jwt}`,
      "apns-topic": request.bundleId,
      "apns-push-type": "alert",
      "content-type": "application/json",
    },
    body: JSON.stringify(request.payload),
  });
  return response.status;
}

/**
 * Banner a Mac that is not focused. A focused window checks in and is skipped. A dead token is dropped.
 */
export async function notifyInboxChange(options: {
  fetch: FetchLike;
  email: string;
  historyId: string;
  nowMs: number;
  hmacSecret: string;
  store: DeviceStore;
  apns: ApnsCredentials;
  google: GoogleOauth | null;
  log?: (message: string) => void;
}): Promise<void> {
  const channel = await channelId(options.email, options.hmacSecret);
  const seenBefore = new Date(options.nowMs - STALE_AFTER_MS).toISOString();
  const devices = await staleDevices(options.fetch, options.store, channel, seenBefore);
  if (devices.length === 0) return;
  const jwt = await signApnsJwt(options.apns, Math.floor(options.nowMs / 1000));
  for (const device of devices) {
    if (!options.google || !device.refreshToken || !device.historyId) {
      if (device.historyId === "" && options.historyId) await rememberHistory(options.fetch, options.store, device.token, options.historyId);
      continue;
    }
    let payload: Record<string, unknown> | null = null;
    try {
      const access = await refreshGoogleAccess(options.fetch, options.google, device.refreshToken);
      const notice = await newestMailNotice(options.fetch, access, device.historyId);
      if (notice) payload = mailAlert(notice.sender, notice.subject, notice.threadId, notice.snippet);
    } catch (error) {
      const message = error instanceof Error ? error.message : "could not read the new message";
      options.log?.(`apple push skipped: ${message}`);
    }
    await rememberHistory(options.fetch, options.store, device.token, options.historyId);
    if (!payload) continue;
    const status = await sendApns(options.fetch, { token: device.token, jwt, bundleId: options.apns.bundleId, payload });
    if (status === 410 || status === 400) {
      await deleteDevice(options.fetch, options.store, device.token);
      continue;
    }
    if (status !== 200) options.log?.(`apple push answered ${status}`);
  }
}
