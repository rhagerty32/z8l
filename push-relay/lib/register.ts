import { channelId, realtimeClaims, topicFor } from "./channel.ts";
import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { signHs256 } from "./jwt.ts";

export type RegisterDeps = {
  /** Google token to the verified account email. Throws RelayError. */
  verifyUser(token: string): Promise<{ email: string }>;
  nowSec(): number;
  /** Null when the function secrets are not set up. */
  config: { hmacSecret: string; jwtSecret: string; watchTopic: string } | null;
  log?: (message: string) => void;
};

export type RegisterResult = {
  channel: string;
  /** Realtime topic to join (without the `realtime:` prefix the socket adds). */
  topic: string;
  jwt: string;
  /** Epoch seconds. */
  expiresAt: number;
  /** The Pub/Sub topic the app passes to users.watch. */
  watchTopic: string;
};

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/**
 * POST with `Authorization: Bearer <the user's Google token>`. Verifies it with Google, derives the
 * opaque channel id from the verified email, and returns a one-hour JWT that can join only that channel.
 */
export async function handleRegister(request: Request, deps: RegisterDeps): Promise<Response> {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  try {
    const token = bearer(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "relay is not configured");
    const { email } = await deps.verifyUser(token);
    const channel = await channelId(email, deps.config.hmacSecret);
    const nowSec = deps.nowSec();
    const claims = realtimeClaims(channel, nowSec);
    const result: RegisterResult = {
      channel,
      topic: topicFor(channel),
      jwt: await signHs256(claims, deps.config.jwtSecret),
      expiresAt: claims.exp as number,
      watchTopic: deps.config.watchTopic,
    };
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`register failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("register failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}
