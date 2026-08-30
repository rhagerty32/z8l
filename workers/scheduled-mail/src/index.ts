export interface Env {
  SCHEDULED_MAIL: KVNamespace;
  INGEST_KEY: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;
}

type ScheduleRecord = {
  draftId: string;
  sendAt: number;
  refreshToken: string;
  attempts: number;
};

type ScheduleBody = {
  draftId?: unknown;
  sendAt?: unknown;
  refreshToken?: unknown;
};

const KV_PREFIX = "mail:";
const MAX_ATTEMPTS = 5;
const FORBIDDEN_BODY_KEYS = new Set([
  "raw",
  "body",
  "message",
  "html",
  "text",
  "attachments",
  "subject",
  "to",
  "cc",
  "bcc",
]);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/schedule") {
      return handleSchedule(request, env);
    }
    if (request.method === "DELETE" && url.pathname.startsWith("/schedule/")) {
      return handleCancel(request, env, url.pathname.slice("/schedule/".length));
    }
    return json({ error: "Not found" }, 404);
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(processDue(env));
  },
};

async function handleSchedule(request: Request, env: Env): Promise<Response> {
  if (!authorized(request, env)) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: ScheduleBody;
  try {
    body = (await request.json()) as ScheduleBody;
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (!body || typeof body !== "object") {
    return json({ error: "Invalid body" }, 400);
  }

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_BODY_KEYS.has(key)) {
      return json({ error: "Message content must not be sent to the scheduler" }, 400);
    }
  }

  const draftId = typeof body.draftId === "string" ? body.draftId.trim() : "";
  const refreshToken = typeof body.refreshToken === "string" ? body.refreshToken.trim() : "";
  const sendAt = parseSendAt(body.sendAt);

  if (!draftId) return json({ error: "draftId is required" }, 400);
  if (!refreshToken) return json({ error: "refreshToken is required" }, 400);
  if (sendAt === null) return json({ error: "sendAt must be an ISO string or unix ms" }, 400);
  if (sendAt <= Date.now()) return json({ error: "sendAt must be in the future" }, 400);

  const id = crypto.randomUUID();
  const record: ScheduleRecord = { draftId, sendAt, refreshToken, attempts: 0 };
  await env.SCHEDULED_MAIL.put(`${KV_PREFIX}${id}`, JSON.stringify(record));

  return json({ id, sendAt: new Date(sendAt).toISOString() }, 201);
}

async function handleCancel(request: Request, env: Env, id: string): Promise<Response> {
  if (!authorized(request, env)) {
    return json({ error: "Unauthorized" }, 401);
  }
  const trimmed = id.trim();
  if (!trimmed) return json({ error: "Missing schedule id" }, 400);
  await env.SCHEDULED_MAIL.delete(`${KV_PREFIX}${trimmed}`);
  return json({ ok: true });
}

async function processDue(env: Env): Promise<void> {
  const now = Date.now();
  let cursor: string | undefined;
  do {
    const page = await env.SCHEDULED_MAIL.list({ prefix: KV_PREFIX, cursor });
    for (const key of page.keys) {
      const raw = await env.SCHEDULED_MAIL.get(key.name);
      if (!raw) continue;
      let record: ScheduleRecord;
      try {
        record = JSON.parse(raw) as ScheduleRecord;
      } catch {
        await env.SCHEDULED_MAIL.delete(key.name);
        continue;
      }
      if (!record.sendAt || record.sendAt > now) continue;
      await sendDue(env, key.name, record);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}

async function sendDue(env: Env, key: string, record: ScheduleRecord): Promise<void> {
  try {
    const accessToken = await refreshAccessToken(env, record.refreshToken);
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": "z8l-scheduled-mail/0.1",
      },
      body: JSON.stringify({ id: record.draftId }),
    });
    if (response.ok) {
      await env.SCHEDULED_MAIL.delete(key);
      return;
    }
    const transient = response.status === 429 || response.status === 503;
    if (!transient && response.status >= 400 && response.status < 500) {
      await env.SCHEDULED_MAIL.delete(key);
      return;
    }
    await bumpAttempts(env, key, record);
  } catch {
    await bumpAttempts(env, key, record);
  }
}

async function bumpAttempts(env: Env, key: string, record: ScheduleRecord): Promise<void> {
  const attempts = (record.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await env.SCHEDULED_MAIL.delete(key);
    return;
  }
  const next: ScheduleRecord = { ...record, attempts };
  await env.SCHEDULED_MAIL.put(key, JSON.stringify(next));
}

async function refreshAccessToken(env: Env, refreshToken: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (env.GOOGLE_CLIENT_SECRET) {
    body.set("client_secret", env.GOOGLE_CLIENT_SECRET);
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`token refresh failed: ${text || response.status}`);
  }
  const payload = JSON.parse(text) as { access_token?: string };
  if (!payload.access_token) throw new Error("token refresh missing access_token");
  return payload.access_token;
}

function authorized(request: Request, env: Env): boolean {
  const expected = env.INGEST_KEY?.trim();
  if (!expected) return false;
  const auth = request.headers.get("Authorization")?.trim();
  if (auth === `Bearer ${expected}`) return true;
  const header = request.headers.get("X-Ingest-Key")?.trim();
  return header === expected;
}

function parseSendAt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? Math.floor(value) : Math.floor(value * 1000);
  }
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return null;
    return ms;
  }
  return null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
