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

/** Desktop OAuth client used to read From and Subject for a quit-time banner. */
export function googleOauthEnv(env: EnvReader) {
  const clientId = (value(env, "GOOGLE_OAUTH_CLIENT_IDS") ?? "").split(",")[0]?.trim() ?? "";
  const clientSecret = value(env, "GOOGLE_OAUTH_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/** Absent when the APNs key is not configured. The Gmail relay still runs. */
export function apnsEnv(env: EnvReader) {
  const keyId = value(env, "APNS_KEY_ID");
  const teamId = value(env, "APNS_TEAM_ID");
  const privateKey = value(env, "APNS_PRIVATE_KEY");
  const bundleId = value(env, "APNS_BUNDLE_ID") ?? "app.z8l.desktop";
  if (!keyId || !teamId || !privateKey) return null;
  return { keyId, teamId, privateKey, bundleId };
}

/**
 * iOS silent pushes. Prefers APNS_KEY_P8, then the Mac APNS_PRIVATE_KEY.
 * Bundle defaults to email.z8l so a Mac APNS_BUNDLE_ID does not steal the iOS topic.
 */
export function iosApnsEnv(env: EnvReader) {
  const keyId = value(env, "APNS_KEY_ID");
  const teamId = value(env, "APNS_TEAM_ID");
  const rawKey = value(env, "APNS_KEY_P8") ?? value(env, "APNS_PRIVATE_KEY");
  if (!keyId || !teamId || !rawKey) return null;
  // A Mac deploy may already set APNS_BUNDLE_ID to app.z8l.desktop. iOS keeps email.z8l
  // unless APNS_IOS_BUNDLE_ID is set, or APNS_BUNDLE_ID itself is the iOS id.
  const configuredBundle = value(env, "APNS_IOS_BUNDLE_ID") ?? value(env, "APNS_BUNDLE_ID");
  const bundleId = configuredBundle && configuredBundle !== "app.z8l.desktop" ? configuredBundle : "email.z8l";
  const useSandbox = (value(env, "APNS_USE_SANDBOX") ?? "").toLowerCase() === "true";
  return { keyId, teamId, privateKey: rawKey, bundleId, useSandbox };
}

/** Cross-device dismiss: Google token, HMAC channel, and the service-role store. */
export function dismissEnv(env: EnvReader) {
  const allowedClientIds = (value(env, "GOOGLE_OAUTH_CLIENT_IDS") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const hmacSecret = value(env, "RELAY_HMAC_SECRET");
  const supabaseUrl = value(env, "SUPABASE_URL");
  const serviceKey = serviceKeyFrom(env);
  return {
    allowedClientIds,
    config: allowedClientIds.length > 0 && hmacSecret && supabaseUrl && serviceKey ? { hmacSecret, store: { supabaseUrl, serviceKey } } : null,
  };
}

/** Typing joins need the HMAC and JWT secrets, not the Gmail watch topic. */
export function typingEnv(env: EnvReader) {
  const allowedClientIds = (value(env, "GOOGLE_OAUTH_CLIENT_IDS") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const hmacSecret = value(env, "RELAY_HMAC_SECRET");
  const jwtSecret = value(env, "RELAY_JWT_SECRET");
  return {
    allowedClientIds,
    config: allowedClientIds.length > 0 && hmacSecret && jwtSecret ? { hmacSecret, jwtSecret } : null,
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

/**
 * Spaces sessions: verify the Google token, find or create the user's Supabase account, mint a one-hour
 * PostgREST JWT for that account. Needs the service key (account lookup) and the legacy JWT secret.
 */
export function spacesEnv(env: EnvReader) {
  const allowedClientIds = (value(env, "GOOGLE_OAUTH_CLIENT_IDS") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const jwtSecret = value(env, "RELAY_JWT_SECRET");
  const supabaseUrl = value(env, "SUPABASE_URL");
  const serviceKey = serviceKeyFrom(env);
  return {
    allowedClientIds,
    config: allowedClientIds.length > 0 && jwtSecret && supabaseUrl && serviceKey ? { jwtSecret, supabaseUrl, serviceKey } : null,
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
