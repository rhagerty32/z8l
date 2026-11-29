import { channelFromListenToken, pingKey } from "./channel.ts";
import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import type { Redis } from "./redis.ts";
import { jsonResponse } from "./register.ts";

export type ListenDeps = {
  nowSec(): number;
  redis: Redis | null;
  /** Null when the secrets are not set up. */
  config: { jwtSecret: string; pollSec: number } | null;
  /** Kill switch (RELAY_DISABLED=1): answer 503 so every app falls back to its own 60 s check at once. */
  disabled: boolean;
  log?: (message: string) => void;
};

export type ListenResult = {
  /** Newest historyId Gmail told us about for this mailbox, or null if none yet. */
  historyId: string | null;
  /** Seconds until the next ask. */
  pollSec: number;
};

/**
 * GET with `Authorization: Bearer <listen token from gmail-register>`. One Redis GET, no loop, no hold:
 * a Vercel Hobby function is billed for provisioned memory (2 GB, fixed) for as long as a request is open, so
 * holding a request open for minutes per app would use the whole 360 GB-hour monthly allowance in a week.
 * The channel comes only from the verified token, so a caller can read nothing but their own mailbox's ping.
 */
export async function handleListen(request: Request, deps: ListenDeps): Promise<Response> {
  if (request.method !== "GET") return jsonResponse(405, { error: "method not allowed" });
  try {
    const token = bearer(request.headers.get("authorization"));
    if (deps.disabled) throw new RelayError(503, "relay is switched off");
    if (!deps.config || !deps.redis) throw new RelayError(500, "relay is not configured");
    const channel = await channelFromListenToken(token, deps.config.jwtSecret, deps.nowSec());
    const value = await deps.redis.command(["GET", pingKey(channel)]);
    const historyId = typeof value === "string" && /^\d{1,20}$/.test(value) ? value : typeof value === "number" ? String(value) : null;
    const result: ListenResult = { historyId, pollSec: deps.config.pollSec };
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`listen failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("listen failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}
