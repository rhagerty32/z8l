import type { UnsubscribeInfo } from "./types.js";

/**
 * One-click unsubscribe from the `List-Unsubscribe` / `List-Unsubscribe-Post` headers.
 *
 *   1. RFC 8058 one-click: POST `List-Unsubscribe=One-Click` to the https URL.
 *   2. mailto: send the message the header describes, after the user confirms.
 *   3. Open the https (or message-body) link in the browser.
 *
 * Pure logic with injected side effects so it is unit tested without Electron or Gmail.
 */

const MAX_URL = 2048;
const POST_TIMEOUT_MS = 15_000;
const MAX_SAME_ORIGIN_HOPS = 3;

/** Parse the angle-bracketed targets of `List-Unsubscribe` (RFC 2369). */
export function parseListUnsubscribe(header?: string, postHeader?: string): UnsubscribeInfo | undefined {
  if (!header) return undefined;
  let https: string | undefined;
  let http: string | undefined;
  let mailto: string | undefined;
  for (const match of header.matchAll(/<([^<>]+)>/g)) {
    const target = match[1]!.replace(/\s+/g, "");
    if (!target || target.length > MAX_URL) continue;
    const lower = target.toLowerCase();
    if (lower.startsWith("https://")) https ??= target;
    else if (lower.startsWith("http://")) http ??= target;
    else if (lower.startsWith("mailto:")) mailto ??= target;
  }
  if (!https && !http && !mailto) return undefined;
  const oneClick = Boolean(https) && /list-unsubscribe\s*=\s*one-click/i.test(postHeader ?? "");
  const info: UnsubscribeInfo = { oneClick };
  if (https) info.https = https;
  if (http) info.http = http;
  if (mailto) info.mailto = mailto;
  return info;
}

const PRIVATE_HOST = /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i;

/** https only, no credentials, and no hostnames that point at the user's own machine or network. */
export function isSafePostTarget(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".")) return false;
  if (PRIVATE_HOST.test(host)) return false;
  // Any IP literal, v4 or v6. Real senders use hostnames.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("[") || host.includes(":")) return false;
  return true;
}

export type Mailto = { to: string; subject: string; body: string };

export function parseMailto(raw: string): Mailto | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "mailto:") return null;
  const to = decodeURIComponent(url.pathname).split(",")[0]?.trim() ?? "";
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to)) return null;
  const clean = (value: string | null) => (value ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 500);
  const subject = clean(url.searchParams.get("subject")) || "unsubscribe";
  const body = (url.searchParams.get("body") ?? "").slice(0, 2000);
  return { to, subject, body: body || "unsubscribe" };
}

export type UnsubscribeMethod = "one-click" | "mailto" | "browser" | "none";

export type UnsubscribeResult = {
  ok: boolean;
  method: UnsubscribeMethod;
  message: string;
  /** The user declined the mailto confirm. Not a failure. */
  canceled?: boolean;
};

export type UnsubscribeDeps = {
  fetchImpl: typeof fetch;
  /** Ask before sending mail on the user's behalf. */
  confirmMailto: (mailto: Mailto) => Promise<boolean>;
  sendMailto: (mailto: Mailto) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
};

function isHttpUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * RFC 8058 section 3.1. POST with no cookies and no credentials. Redirects are not followed
 * except 307/308 inside the same https origin (they keep the POST). Anything else is a failure.
 */
export async function postOneClick(
  rawUrl: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; status?: number; reason?: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid link" };
  }
  for (let hop = 0; hop <= MAX_SAME_ORIGIN_HOPS; hop += 1) {
    if (!isSafePostTarget(url.toString())) return { ok: false, reason: "unsafe link" };
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "z8l/0.1" },
        body: "List-Unsubscribe=One-Click",
        redirect: "manual",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      });
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : "network error" };
    }
    if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status };
    if (response.status === 307 || response.status === 308) {
      const location = response.headers.get("location");
      if (location) {
        try {
          const next = new URL(location, url);
          if (next.origin === url.origin) {
            url = next;
            continue;
          }
        } catch {
          /* fall through */
        }
      }
      return { ok: false, status: response.status, reason: "redirected to another host" };
    }
    return { ok: false, status: response.status, reason: `HTTP ${response.status}` };
  }
  return { ok: false, reason: "too many redirects" };
}

export async function runUnsubscribe(
  info: UnsubscribeInfo | undefined,
  bodyLink: string | undefined,
  sender: string,
  deps: UnsubscribeDeps,
): Promise<UnsubscribeResult> {
  let oneClickFailure: string | undefined;
  if (info?.oneClick && info.https) {
    const posted = await postOneClick(info.https, deps.fetchImpl);
    if (posted.ok) {
      return { ok: true, method: "one-click", message: `Unsubscribed from ${sender}` };
    }
    oneClickFailure = posted.reason;
  }

  const mailto = info?.mailto ? parseMailto(info.mailto) : null;
  if (mailto) {
    const approved = await deps.confirmMailto(mailto);
    if (!approved) {
      return { ok: false, method: "mailto", canceled: true, message: "Unsubscribe canceled" };
    }
    try {
      await deps.sendMailto(mailto);
      return { ok: true, method: "mailto", message: `Unsubscribe request sent to ${sender}` };
    } catch (error) {
      oneClickFailure = error instanceof Error ? error.message : "could not send";
    }
  }

  const link = [info?.https, info?.http, bodyLink].find(isHttpUrl);
  if (link) {
    try {
      await deps.openExternal(link);
      return {
        ok: true,
        method: "browser",
        message: oneClickFailure
          ? `One-click did not work (${oneClickFailure}). Opened the unsubscribe page in your browser.`
          : "Opened the unsubscribe page in your browser. Finish there.",
      };
    } catch (error) {
      return {
        ok: false,
        method: "browser",
        message: `Could not open the unsubscribe page: ${error instanceof Error ? error.message : "unknown error"}`,
      };
    }
  }

  return {
    ok: false,
    method: "none",
    message: oneClickFailure
      ? `Unsubscribe failed (${oneClickFailure}) and there is no other link.`
      : "This message has no unsubscribe link.",
  };
}
