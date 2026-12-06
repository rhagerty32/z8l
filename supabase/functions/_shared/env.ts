/** Reads the function secrets. Every name here is set with `supabase secrets set`, never shipped in the app. */

export type EnvReader = (name: string) => string | undefined;

function value(env: EnvReader, name: string): string | null {
  const raw = env(name)?.trim();
  return raw ? raw : null;
}

export function pushEnv(env: EnvReader) {
  const audience = value(env, "PUBSUB_AUDIENCE");
  const serviceAccountEmail = value(env, "PUBSUB_SA_EMAIL");
  const hmacSecret = value(env, "RELAY_HMAC_SECRET");
  const supabaseUrl = value(env, "SUPABASE_URL");
  const serviceKey = serviceKeyFrom(env);
  return {
    auth: audience && serviceAccountEmail ? { audience, serviceAccountEmail } : null,
    config: hmacSecret && supabaseUrl && serviceKey ? { hmacSecret, supabaseUrl, serviceKey } : null,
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
        ? { hmacSecret, jwtSecret, watchTopic }
        : null,
  };
}

/** The legacy service_role key if present, else the default secret key. Either bypasses RLS. */
export function serviceRoleKey(env: EnvReader): string | null {
  return serviceKeyFrom(env);
}

/** The legacy service_role key if present, else the default secret key. Either bypasses RLS for the broadcast. */
function serviceKeyFrom(env: EnvReader): string | null {
  const legacy = value(env, "SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const keys = value(env, "SUPABASE_SECRET_KEYS");
  if (!keys) return null;
  try {
    const parsed = JSON.parse(keys) as Record<string, unknown>;
    return typeof parsed.default === "string" ? parsed.default : null;
  } catch {
    return null;
  }
}
