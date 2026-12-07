import { b64urlDecode, fromUtf8 } from "./b64.ts";
import { channelId, topicFor } from "./channel.ts";
import { RelayError } from "./errors.ts";
import type { FetchLike } from "./google.ts";

export type PushDeps = {
  /** Throws RelayError(401/403) unless the Authorization header is Google's OIDC token for our subscription. */
  authenticate(authorization: string | null): Promise<void>;
  fetch: FetchLike;
  /** Null when the function secrets are not set up. */
  config: { hmacSecret: string; supabaseUrl: string; serviceKey: string } | null;
  log?: (message: string) => void;
  /**
   * After the Realtime ping. A failure here is logged and still acked: Pub/Sub must not redeliver
   * mail just because a banner could not be sent.
   */
  afterBroadcast?(note: GmailNotification): Promise<void>;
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

/** One batched REST broadcast to a private channel. The payload is a ping and a historyId, never mail. */
export async function broadcastChanged(
  deps: { fetch: FetchLike; supabaseUrl: string; serviceKey: string },
  channel: string,
  historyId: string,
): Promise<void> {
  let response: Response;
  try {
    response = await deps.fetch(`${deps.supabaseUrl.replace(/\/+$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: deps.serviceKey, authorization: `Bearer ${deps.serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ topic: topicFor(channel), event: "changed", payload: { historyId }, private: true }],
      }),
    });
  } catch {
    throw new RelayError(502, "could not reach Realtime");
  }
  if (!response.ok) throw new RelayError(502, `Realtime broadcast failed (${response.status})`);
}

/**
 * Pub/Sub push endpoint. 204 acks the message. Auth failures are 401/403 (Pub/Sub retries, nothing is
 * broadcast). A message we can never use is acked and dropped so it is not redelivered forever. A
 * Realtime failure is a 502 so Pub/Sub retries it with backoff.
 */
export async function handlePush(request: Request, deps: PushDeps): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  try {
    await deps.authenticate(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "relay is not configured");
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
    await broadcastChanged(
      { fetch: deps.fetch, supabaseUrl: deps.config.supabaseUrl, serviceKey: deps.config.serviceKey },
      channel,
      note.historyId,
    );
    if (deps.afterBroadcast) {
      try {
        await deps.afterBroadcast(note);
      } catch (error) {
        const message = error instanceof Error ? error.message : "apple push failed";
        deps.log?.(`push: apple notification skipped: ${message}`);
      }
    }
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
