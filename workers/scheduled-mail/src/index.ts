import {
  plainTextsFromGmailThread,
  processDue,
  route,
  type GmailPorts,
  type Kv,
  type ThreadMessage,
  type WorkerCtx,
} from "./logic";

export interface Env {
  SCHEDULED_MAIL: KVNamespace;
  INGEST_KEY: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** HMAC secret for reviewer action links. Optional; replies still count without it. */
  REVIEW_LINK_SECRET?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return route(request, ctxFrom(env));
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(processDue(ctxFrom(env)));
  },
};

function ctxFrom(env: Env): WorkerCtx {
  return {
    kv: kvFrom(env.SCHEDULED_MAIL),
    now: () => Date.now(),
    ingestKey: env.INGEST_KEY ?? "",
    linkSecret: env.REVIEW_LINK_SECRET ?? "",
    gmail: gmailFrom(env),
    verifyUser: (token) => verifyGoogleAccessToken(token, env.GOOGLE_CLIENT_ID),
  };
}

async function verifyGoogleAccessToken(token: string, clientId: string): Promise<{ email: string }> {
  const response = await fetch("https://oauth2.googleapis.com/tokeninfo", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ access_token: token }),
  });
  if (!response.ok) throw new Error("unauthorized");
  const info = (await response.json()) as {
    aud?: string;
    azp?: string;
    email?: string;
    email_verified?: string | boolean;
    expires_in?: string | number;
  };
  const aud = info.aud ?? "";
  const azp = info.azp || aud;
  const expiresIn = Number(info.expires_in);
  const verified = info.email_verified === true || info.email_verified === "true";
  if (!clientId || aud !== clientId || azp !== clientId || !verified || !info.email?.includes("@") || !(expiresIn > 0)) {
    throw new Error("unauthorized");
  }
  return { email: info.email.toLowerCase() };
}

function kvFrom(ns: KVNamespace): Kv {
  return {
    get: (key) => ns.get(key),
    put: (key, value) => ns.put(key, value),
    delete: (key) => ns.delete(key),
    list: async (opts) => {
      const page = await ns.list({ prefix: opts.prefix, cursor: opts.cursor });
      return {
        keys: page.keys.map((key) => ({ name: key.name })),
        list_complete: page.list_complete,
        cursor: "cursor" in page ? page.cursor : undefined,
      };
    },
  };
}

function gmailFrom(env: Env): GmailPorts {
  return {
    refresh: (refreshToken) => refreshAccessToken(env, refreshToken),
    sendDraft: async (accessToken, draftId) => {
      const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": "z8l-scheduled-mail/0.1",
        },
        body: JSON.stringify({ id: draftId }),
      });
      return { ok: response.ok, status: response.status };
    },
    readThread: async (accessToken, threadId) => {
      const response = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}`, "User-Agent": "z8l-scheduled-mail/0.1" } },
      );
      if (!response.ok) throw new Error(`thread ${response.status}`);
      return plainTextsFromGmailThread(await response.json()) satisfies ThreadMessage[];
    },
    notify: async (accessToken, to, subject, body) => {
      const raw = noticeRaw(to, subject, body);
      const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": "z8l-scheduled-mail/0.1",
        },
        body: JSON.stringify({ raw }),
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

async function refreshAccessToken(env: Env, refreshToken: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (env.GOOGLE_CLIENT_SECRET) body.set("client_secret", env.GOOGLE_CLIENT_SECRET);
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
