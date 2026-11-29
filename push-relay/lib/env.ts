/** Reads the relay's settings. Every name here is a Vercel environment variable, never shipped in the app. */

export type EnvReader = (name: string) => string | undefined;

function value(env: EnvReader, name: string): string | null {
  const raw = env(name)?.trim();
  return raw ? raw : null;
}

/** Upstash's own names first, then the ones the Vercel Marketplace integration injects. */
export function redisEnv(env: EnvReader): { url: string; token: string } | null {
  const url = value(env, "UPSTASH_REDIS_REST_URL") ?? value(env, "KV_REST_API_URL");
  const token = value(env, "UPSTASH_REDIS_REST_TOKEN") ?? value(env, "KV_REST_API_TOKEN");
  return url && token && /^https:\/\//.test(url) ? { url, token } : null;
}

export const DEFAULT_POLL_SEC = 30;
export const MIN_POLL_SEC = 10;
export const MAX_POLL_SEC = 300;

/** RELAY_POLL_SECONDS, clamped to 10..300 so a typo cannot spin the apps or stall them. */
export function pollSeconds(env: EnvReader): number {
  const parsed = Number(value(env, "RELAY_POLL_SECONDS"));
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_POLL_SEC;
  return Math.min(MAX_POLL_SEC, Math.max(MIN_POLL_SEC, Math.round(parsed)));
}

export function pushEnv(env: EnvReader) {
  const audience = value(env, "PUBSUB_AUDIENCE");
  const serviceAccountEmail = value(env, "PUBSUB_SA_EMAIL");
  const hmacSecret = value(env, "RELAY_HMAC_SECRET");
  return {
    auth: audience && serviceAccountEmail ? { audience, serviceAccountEmail } : null,
    config: hmacSecret ? { hmacSecret } : null,
    redis: redisEnv(env),
  };
}

export function registerEnv(env: EnvReader) {
  const allowedClientIds = (value(env, "GOOGLE_OAUTH_CLIENT_IDS") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const hmacSecret = value(env, "RELAY_HMAC_SECRET");
  const jwtSecret = value(env, "RELAY_JWT_SECRET");
  const watchTopic = value(env, "GMAIL_WATCH_TOPIC");
  return {
    allowedClientIds,
    config:
      allowedClientIds.length > 0 && hmacSecret && jwtSecret && watchTopic && /^projects\/[^/]+\/topics\/[^/]+$/.test(watchTopic)
        ? { hmacSecret, jwtSecret, watchTopic, pollSec: pollSeconds(env) }
        : null,
  };
}

export function listenEnv(env: EnvReader) {
  const jwtSecret = value(env, "RELAY_JWT_SECRET");
  const flag = value(env, "RELAY_DISABLED")?.toLowerCase();
  return {
    config: jwtSecret ? { jwtSecret, pollSec: pollSeconds(env) } : null,
    redis: redisEnv(env),
    disabled: flag === "1" || flag === "true" || flag === "yes",
  };
}
