import { RelayError } from "./errors.ts";
import { looksLikeJwt, verifyGoogleJwt, type CertSource, type Jwk } from "./jwt.ts";

export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const CERT_TTL_MS = 60 * 60 * 1000;
/** Do not refetch certs more than once a minute, whatever tokens arrive. */
const CERT_MIN_REFETCH_MS = 60 * 1000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Google's signing keys, cached for an hour. A forced refresh (unknown key id) is rate limited. */
export function createCertSource(fetchFn: FetchLike, nowMs: () => number): CertSource {
  let keys: Jwk[] = [];
  let fetchedAt = 0;
  return async (forceRefresh = false) => {
    const age = nowMs() - fetchedAt;
    const stale = keys.length === 0 || age >= CERT_TTL_MS;
    const forced = forceRefresh && age >= CERT_MIN_REFETCH_MS;
    if (!stale && !forced) return keys;
    try {
      const response = await fetchFn(GOOGLE_CERTS_URL);
      if (!response.ok) throw new Error(`certs ${response.status}`);
      const body = (await response.json()) as { keys?: Jwk[] };
      if (!Array.isArray(body.keys) || body.keys.length === 0) throw new Error("no keys");
      keys = body.keys;
      fetchedAt = nowMs();
    } catch {
      // Keep serving the last good keys if Google is briefly unreachable.
      if (keys.length === 0) throw new RelayError(503, "could not load Google signing keys");
      fetchedAt = nowMs() - CERT_TTL_MS + CERT_MIN_REFETCH_MS;
    }
    return keys;
  };
}

export type PushTokenOptions = { audience: string; serviceAccountEmail: string; nowSec: number };

/**
 * Pub/Sub push authentication: the `Authorization: Bearer` header carries a Google-signed OIDC token for
 * the push subscription's service account, with the audience set on the subscription. All three are
 * checked: signature against Google's certs, audience, and the service-account email (verified).
 */
export async function verifyPubsubPushToken(authorization: string | null, certs: CertSource, options: PushTokenOptions): Promise<void> {
  const token = bearer(authorization);
  const claims = await verifyGoogleJwt(token, certs, {
    issuers: GOOGLE_ISSUERS,
    audiences: [options.audience],
    now: options.nowSec,
  });
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (!email || email !== options.serviceAccountEmail.toLowerCase()) throw new RelayError(403, "wrong service account");
  if (claims.email_verified !== true && claims.email_verified !== "true") throw new RelayError(403, "service account email not verified");
}

export type UserTokenOptions = { allowedClientIds: string[]; nowSec: number };

/**
 * Who is this Google user? Accepts the app's Google access token (checked with Google's tokeninfo
 * endpoint) or a Google ID token (checked against Google's certs). Either way the token must have been
 * issued to one of OUR OAuth client ids, so a token minted for some other app cannot register here.
 */
export async function verifyGoogleUser(
  token: string,
  deps: { fetch: FetchLike; certs: CertSource },
  options: UserTokenOptions,
): Promise<{ email: string }> {
  const { email } = await checkGoogleToken(token, deps, options);
  return { email };
}

/**
 * Same checks as verifyGoogleUser, plus Google's stable account id (`sub`). Spaces keys the Supabase
 * account by `sub`, so a renamed Gmail address keeps the same Spaces.
 */
export async function verifyGoogleIdentity(
  token: string,
  deps: { fetch: FetchLike; certs: CertSource },
  options: UserTokenOptions,
): Promise<{ email: string; sub: string }> {
  const { email, sub } = await checkGoogleToken(token, deps, options);
  return { email, sub: requireSub(sub) };
}

async function checkGoogleToken(
  token: string,
  deps: { fetch: FetchLike; certs: CertSource },
  options: UserTokenOptions,
): Promise<{ email: string; sub: unknown }> {
  if (looksLikeJwt(token)) {
    const claims = await verifyGoogleJwt(token, deps.certs, {
      issuers: GOOGLE_ISSUERS,
      audiences: options.allowedClientIds,
      now: options.nowSec,
    });
    return { email: requireEmail(claims.email, claims.email_verified), sub: claims.sub };
  }

  let response: Response;
  try {
    response = await deps.fetch(GOOGLE_TOKENINFO_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: token }).toString(),
    });
  } catch {
    throw new RelayError(503, "could not reach Google");
  }
  if (response.status >= 500) throw new RelayError(503, "Google token check unavailable");
  if (!response.ok) throw new RelayError(401, "Google rejected the token");
  const info = (await response.json()) as Record<string, unknown>;
  const aud = typeof info.aud === "string" ? info.aud : "";
  const azp = typeof info.azp === "string" ? info.azp : aud;
  if (!options.allowedClientIds.includes(aud) || !options.allowedClientIds.includes(azp)) {
    throw new RelayError(401, "token was not issued to this app");
  }
  const expiresIn = Number(info.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw new RelayError(401, "token expired");
  return { email: requireEmail(info.email, info.email_verified), sub: info.sub };
}

function requireSub(sub: unknown): string {
  if (typeof sub !== "string" || !/^[0-9A-Za-z_-]{1,255}$/.test(sub)) throw new RelayError(401, "token has no account id");
  return sub;
}

function requireEmail(email: unknown, verified: unknown): string {
  if (typeof email !== "string" || !email.includes("@")) throw new RelayError(401, "token has no email");
  if (verified !== true && verified !== "true") throw new RelayError(401, "email is not verified");
  return email;
}

export function bearer(header: string | null): string {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  if (!match) throw new RelayError(401, "missing bearer token");
  return match[1];
}

export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

/**
 * The Google Workspace domain (`hd`) of an access token's account: a lowercase domain, null for a personal
 * Gmail account, undefined when Google could not be asked (keep whatever was stored). Collaborative Spaces
 * use it for "same organization" checks; the email domain alone is never trusted for that.
 */
export async function fetchGoogleHd(token: string, fetchFn: FetchLike): Promise<string | null | undefined> {
  if (looksLikeJwt(token)) return undefined;
  try {
    const response = await fetchFn(GOOGLE_USERINFO_URL, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) return undefined;
    const info = (await response.json()) as Record<string, unknown>;
    const hd = typeof info.hd === "string" ? info.hd.trim().toLowerCase() : "";
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(hd) ? hd : null;
  } catch {
    return undefined;
  }
}
