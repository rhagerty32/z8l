import { b64urlDecode, fromUtf8 } from "./b64.ts";
import { channelId, PING_TTL_SEC, pingKey } from "./channel.ts";
import { RelayError } from "./errors.ts";
import type { Redis } from "./redis.ts";

export type PushDeps = {
  /** Throws RelayError(401/403) unless the Authorization header is Google's OIDC token for our subscription. */
  authenticate(authorization: string | null): Promise<void>;
  redis: Redis | null;
  /** Null when the function secrets are not set up. */
  config: { hmacSecret: string } | null;
  log?: (message: string) => void;
};

export type GmailNotification = { emailAddress: string; historyId: string };

/** Pub/Sub push body: `{ message: { data: <base64 of {"emailAddress","historyId"}> }, subscription }`. */
export function decodePushBody(body: unknown): GmailNotification | null {
  const data = (body as { message?: { data?: unknown } } | null)?.message?.data;
  if (typeof data !== "string") return null;
  try {
    const json = JSON.parse(fromUtf8(b64urlDecode(data))) as { emailAddress?: unknown; historyId?: unknown };
    const historyId = typeof json.historyId === "number" ? String(json.historyId) : json.historyId;
    if (typeof json.emailAddress !== "string" || !json.emailAddress.includes("@")) return null;
    if (typeof historyId !== "string" || !/^\d{1,20}$/.test(historyId)) return null;
    return { emailAddress: json.emailAddress, historyId };
  } catch {
    return null;
  }
}

/**
 * Pub/Sub push endpoint. One Redis command per message: `SET z8l:ping:<channel> <historyId> EX 7d`.
 * The app reads it with a single GET. 204 acks. Auth failures are 401/403 (nothing is stored). A message
 * we can never use is acked and dropped so it is not redelivered forever. A Redis failure is a 503 so
 * Pub/Sub retries it with backoff.
 */
export async function handlePush(request: Request, deps: PushDeps): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  try {
    await deps.authenticate(request.headers.get("authorization"));
    if (!deps.config || !deps.redis) throw new RelayError(500, "relay is not configured");
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const note = decodePushBody(body);
    if (!note) {
      deps.log?.("push: dropped a message with no usable notification");
      return new Response(null, { status: 204 });
    }
    const channel = await channelId(note.emailAddress, deps.config.hmacSecret);
    await deps.redis.command(["SET", pingKey(channel), note.historyId, "EX", PING_TTL_SEC]);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`push failed (${error.status}): ${error.message}`);
      return new Response(error.message, { status: error.status });
    }
    deps.log?.("push failed: unexpected error");
    return new Response("internal error", { status: 500 });
  }
}
