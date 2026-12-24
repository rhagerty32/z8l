import { b64urlEncode, b64urlJson, utf8 } from "./b64.ts";
import { channelId } from "./channel.ts";
import { mailAlert, newestInboxNotice, newestMailNotice, refreshGoogleAccess, type GoogleOauth } from "./gmailNotice.ts";
import type { FetchLike } from "./google.ts";

/**
 * How long a focused Mac may stay silent before a remote banner is allowed.
 * The app refreshes last-seen well inside this window, and it marks quit or blur immediately.
 */
export const STALE_AFTER_MS = 30 * 60 * 1000;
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

export type QuietDevice = { token: string; refreshToken: string; historyId: string; skipLabels: string[] };

const NOTICE_SKIP_LABELS = new Set(["CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]);

function noticeSkipLabels(value: unknown): string[] {
  const raw = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : [];
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const label = item.trim();
    if (NOTICE_SKIP_LABELS.has(label) && !ids.includes(label)) ids.push(label);
  }
  return ids;
}

export type StoredDevice = {
  token: string;
  channel: string;
  lastSeenAt: string;
  refreshToken: string;
  historyId: string;
  skipLabels: string[];
};

export async function readDevice(fetch: FetchLike, store: DeviceStore, token: string): Promise<StoredDevice | null> {
  const headers = serviceHeaders(store.serviceKey);
  const base = `${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?token=eq.${encodeURIComponent(token)}`;
  const withSkip = await fetch(`${base}&select=token,channel,last_seen_at,refresh_token,history_id,skip_labels`, { headers });
  const response = withSkip.ok
    ? withSkip
    : await fetch(`${base}&select=token,channel,last_seen_at,refresh_token,history_id`, { headers });
  if (!response.ok) return null;
  let rows: Array<{
    token?: unknown;
    channel?: unknown;
    last_seen_at?: unknown;
    refresh_token?: unknown;
    history_id?: unknown;
    skip_labels?: unknown;
  }>;
  try {
    rows = (await response.json()) as typeof rows;
  } catch {
    return null;
  }
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row || typeof row.token !== "string" || typeof row.channel !== "string" || typeof row.last_seen_at !== "string") return null;
  return {
    token: row.token,
    channel: row.channel,
    lastSeenAt: row.last_seen_at,
    refreshToken: typeof row.refresh_token === "string" ? row.refresh_token : "",
    historyId: typeof row.history_id === "string" ? row.history_id : "",
    skipLabels: noticeSkipLabels(row.skip_labels),
  };
}

/** True when a repeat register would only bump last_seen and nothing else changed. */
export function deviceRegisterUnchanged(
  existing: StoredDevice,
  next: { channel: string; seenAt: string; refreshToken?: string; historyId?: string; skipLabels?: readonly string[] },
  nowMs: number,
): boolean {
  if (existing.channel !== next.channel) return false;
  if (next.refreshToken && existing.refreshToken !== next.refreshToken) return false;
  if (next.historyId && existing.historyId !== next.historyId) return false;
  if (next.skipLabels !== undefined && noticeSkipLabels(next.skipLabels).join(",") !== existing.skipLabels.join(",")) return false;
  const quiet = Date.parse(next.seenAt) === 0;
  const wasQuiet = Date.parse(existing.lastSeenAt) === 0;
  if (quiet !== wasQuiet) return false;
  if (quiet) return true;
  return !deviceIsQuiet(existing.lastSeenAt, nowMs);
}

export async function upsertDevice(
  fetch: FetchLike,
  store: DeviceStore,
  device: { token: string; channel: string; seenAt: string; refreshToken?: string; historyId?: string; skipLabels?: readonly string[] },
): Promise<void> {
  const skip = device.skipLabels === undefined ? undefined : noticeSkipLabels(device.skipLabels).join(",");
  const row: Record<string, string> = { token: device.token, channel: device.channel, last_seen_at: device.seenAt };
  if (device.refreshToken) row.refresh_token = device.refreshToken;
  if (device.historyId) row.history_id = device.historyId;
  if (skip !== undefined) row.skip_labels = skip;
  const url = `${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?on_conflict=token`;
  const headers = serviceHeaders(store.serviceKey, { prefer: "resolution=merge-duplicates,return=minimal" });
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(row) });
  if (response.ok) return;
  // A database without skip_labels still keeps the device. The open app clears those banners itself.
  if (skip === undefined) throw new Error(`device upsert failed (${response.status})`);
  const fallback = { ...row };
  delete fallback.skip_labels;
  const retry = await fetch(url, { method: "POST", headers, body: JSON.stringify(fallback) });
  if (!retry.ok) throw new Error(`device upsert failed (${retry.status})`);
  await fetch(`${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?token=eq.${encodeURIComponent(device.token)}`, {
    method: "PATCH",
    headers: serviceHeaders(store.serviceKey, { prefer: "return=minimal" }),
    body: JSON.stringify({ skip_labels: skip }),
  });
}

function quietDevices(rows: Array<{ token?: unknown; refresh_token?: unknown; history_id?: unknown; skip_labels?: unknown }>): QuietDevice[] {
  return rows.flatMap((row) => {
    if (typeof row.token !== "string" || !isDeviceToken(row.token)) return [];
    return [{
      token: row.token,
      refreshToken: typeof row.refresh_token === "string" ? row.refresh_token : "",
      historyId: typeof row.history_id === "string" ? row.history_id : "",
      skipLabels: noticeSkipLabels(row.skip_labels),
    }];
  });
}

export async function staleDevices(fetch: FetchLike, store: DeviceStore, channel: string, seenBefore: string): Promise<QuietDevice[]> {
  const base = `${store.supabaseUrl.replace(/\/+$/, "")}/rest/v1/apns_devices?channel=eq.${encodeURIComponent(channel)}&last_seen_at=lt.${encodeURIComponent(seenBefore)}`;
  const headers = serviceHeaders(store.serviceKey);
  const withSkip = await fetch(`${base}&select=token,refresh_token,history_id,skip_labels`, { headers });
  if (withSkip.ok) return quietDevices(await withSkip.json() as Array<{ token?: unknown; refresh_token?: unknown; history_id?: unknown; skip_labels?: unknown }>);
  const plain = await fetch(`${base}&select=token,refresh_token,history_id`, { headers });
  if (!plain.ok) throw new Error(`device lookup failed (${plain.status})`);
  return quietDevices(await plain.json() as Array<{ token?: unknown; refresh_token?: unknown; history_id?: unknown }>);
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
    let caughtUp = false;
    try {
      const access = await refreshGoogleAccess(options.fetch, options.google, device.refreshToken);
      try {
        const notice = await newestMailNotice(options.fetch, access, device.historyId, device.skipLabels);
        if (notice) payload = mailAlert(notice.sender, notice.subject, notice.threadId, notice.snippet);
        caughtUp = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : "could not read the new message";
        options.log?.(`apple push skipped: ${message}`);
        try {
          const notice = await newestInboxNotice(options.fetch, access, device.skipLabels);
          if (notice) payload = mailAlert(notice.sender, notice.subject, notice.threadId, notice.snippet);
          caughtUp = true;
        } catch (catchUpError) {
          const detail = catchUpError instanceof Error ? catchUpError.message : "inbox catch-up failed";
          options.log?.(`apple push catch-up skipped: ${detail}`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "could not read the new message";
      options.log?.(`apple push skipped: ${message}`);
    }
    if (caughtUp) await rememberHistory(options.fetch, options.store, device.token, options.historyId);
    if (!payload) continue;
    const status = await sendApns(options.fetch, { token: device.token, jwt, bundleId: options.apns.bundleId, payload });
    if (status === 410 || status === 400) {
      await deleteDevice(options.fetch, options.store, device.token);
      continue;
    }
    if (status !== 200) options.log?.(`apple push answered ${status}`);
  }
}
