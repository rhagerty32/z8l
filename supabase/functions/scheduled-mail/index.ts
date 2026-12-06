// Scheduled send. The Mac creates a Gmail draft, then this function stores the draft id,
// send time, and refresh token. A pg_cron job POSTs {"cron":true} every two minutes.
// Client routes verify the caller's Google token. SCHEDULE_INGEST_KEY is cron only.
// Secrets: SCHEDULE_INGEST_KEY, GOOGLE_CLIENT_ID (or GOOGLE_OAUTH_CLIENT_IDS), optional GOOGLE_CLIENT_SECRET, optional REVIEW_LINK_SECRET.
import { serviceRoleKey } from "../_shared/env.ts";
import { createCertSource, verifyGoogleUser } from "../_shared/google.ts";
import { scheduleKv } from "../_shared/scheduleKv.ts";
import {
  plainTextsFromGmailThread,
  processDue,
  route,
  type GmailPorts,
  type ThreadMessage,
  type WorkerCtx,
} from "../_shared/scheduleLogic.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => handle(request, (name) => Deno.env.get(name)));

export async function handle(request: Request, env: (name: string) => string | undefined): Promise<Response> {
  const ctx = workerCtx(env);
  if (!ctx) return json({ error: "Scheduled send is not configured." }, 500);
  const path = functionPath(new URL(request.url));
  if (request.method === "POST" && (path === "/" || path === "")) {
    const body = (await request.json().catch(() => null)) as { cron?: boolean } | null;
    if (body?.cron === true) {
      if (!authorized(request, ctx.ingestKey)) return json({ error: "Unauthorized" }, 401);
      await processDue(ctx);
      return json({ ok: true });
    }
    return json({ error: "Not found" }, 404);
  }
  const url = new URL(request.url);
  url.pathname = path.startsWith("/") ? path : `/${path}`;
  return route(new Request(url, request), ctx);
}

function functionPath(url: URL): string {
  const marker = "/scheduled-mail";
  const at = url.pathname.indexOf(marker);
  if (at < 0) return url.pathname;
  return url.pathname.slice(at + marker.length) || "/";
}

function authorized(request: Request, ingestKey: string): boolean {
  const expected = ingestKey.trim();
  if (!expected) return false;
  const auth = request.headers.get("Authorization")?.trim();
  if (auth === `Bearer ${expected}`) return true;
  return request.headers.get("X-Ingest-Key")?.trim() === expected;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function workerCtx(env: (name: string) => string | undefined): WorkerCtx | null {
  const supabaseUrl = env("SUPABASE_URL")?.trim();
  const serviceKey = serviceRoleKey(env);
  const ingestKey = env("SCHEDULE_INGEST_KEY")?.trim() ?? "";
  const clientIds = allowedClientIds(env);
  if (!supabaseUrl || !serviceKey || !ingestKey || clientIds.length === 0) return null;
  return {
    kv: scheduleKv(supabaseUrl, serviceKey),
    now: () => Date.now(),
    ingestKey,
    linkSecret: env("REVIEW_LINK_SECRET")?.trim() ?? "",
    gmail: gmailPorts(clientIds[0]!, env("GOOGLE_CLIENT_SECRET")?.trim() ?? ""),
    verifyUser: (token) =>
      verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds: clientIds, nowSec: Math.floor(Date.now() / 1000) }),
  };
}

function allowedClientIds(env: (name: string) => string | undefined): string[] {
  const raw = env("GOOGLE_OAUTH_CLIENT_IDS")?.trim() || env("GOOGLE_CLIENT_ID")?.trim() || "";
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function gmailPorts(clientId: string, clientSecret: string): GmailPorts {
  return {
    refresh: (refreshToken) => refreshAccessToken(clientId, clientSecret, refreshToken),
    sendDraft: async (accessToken, draftId) => {
      const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: draftId }),
      });
      return { ok: response.ok, status: response.status };
    },
    readThread: async (accessToken, threadId) => {
      const response = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!response.ok) throw new Error(`thread ${response.status}`);
      return plainTextsFromGmailThread(await response.json()) satisfies ThreadMessage[];
    },
    notify: async (accessToken, to, subject, body) => {
      const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw: noticeRaw(to, subject, body) }),
      });
      if (!response.ok) throw new Error(`notify ${response.status}`);
    },
  };
}

function noticeRaw(to: string, subject: string, text: string): string {
  const lines = [
    `To: ${to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    text,
  ];
  return bytesToBase64Url(new TextEncoder().encode(lines.join("\r\n")));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function refreshAccessToken(clientId: string, clientSecret: string, refreshToken: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: clientId,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (clientSecret) body.set("client_secret", clientSecret);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`token refresh failed: ${text || response.status}`);
  const payload = JSON.parse(text) as { access_token?: string };
  if (!payload.access_token) throw new Error("token refresh missing access_token");
  return payload.access_token;
}
