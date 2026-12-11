import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { signHs256, type Claims } from "./jwt.ts";
import { jsonResponse } from "./register.ts";

/** Issuer of the per-user PostgREST JWT. RLS keys on `sub` (auth.uid()); the issuer is for logs. */
export const SPACES_JWT_ISSUER = "z8l-spaces";
export const SPACES_TOKEN_TTL_SEC = 60 * 60;

export type SpacesAccounts = {
  /** Find or create the Supabase Auth user linked to this Google account. Returns its auth.users id. */
  ensure(identity: { sub: string; email: string }): Promise<string>;
  /** Store the verified Workspace domain (null = personal Gmail) for Collaborative Spaces. */
  setHd?(sub: string, hd: string | null): Promise<void>;
};

export type SpacesSessionDeps = {
  verifyIdentity(token: string): Promise<{ email: string; sub: string }>;
  /** Google Workspace domain for the token's account (null personal, undefined unknown). */
  lookupHd?(token: string): Promise<string | null | undefined>;
  accounts: SpacesAccounts | null;
  jwtSecret: string | null;
  nowSec(): number;
  log?: (message: string) => void;
};

export type SpacesSessionResult = {
  userId: string;
  email: string;
  jwt: string;
  /** Epoch seconds. */
  expiresAt: number;
  /** Verified Workspace domain; null for personal Gmail; absent when unknown. */
  hd?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Claims PostgREST accepts as the signed-in user: auth.uid() = sub, role authenticated. */
export function spacesClaims(userId: string, email: string, nowSec: number): Claims {
  if (!UUID.test(userId)) throw new Error("spaces user id");
  return {
    iss: SPACES_JWT_ISSUER,
    aud: "authenticated",
    role: "authenticated",
    sub: userId.toLowerCase(),
    email: email.toLowerCase(),
    z8l: "spaces",
    iat: nowSec,
    exp: nowSec + SPACES_TOKEN_TTL_SEC,
  };
}

/**
 * POST with `Authorization: Bearer <the user's Google token>`. Signing in to z8l with Google is the whole
 * account: the token is verified with Google (issued to our client id, verified email), the linked
 * Supabase Auth user is found or created, and a one-hour JWT for that user comes back. Every Spaces table
 * has RLS `user_id = auth.uid()`, so the token reads and writes only that user's rows.
 */
export async function handleSpacesSession(request: Request, deps: SpacesSessionDeps): Promise<Response> {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  try {
    const token = bearer(request.headers.get("authorization"));
    if (!deps.accounts || !deps.jwtSecret) throw new RelayError(500, "spaces sync is not configured");
    const identity = await deps.verifyIdentity(token);
    const userId = await deps.accounts.ensure({ sub: identity.sub, email: identity.email.toLowerCase() });
    let hd: string | null | undefined;
    if (deps.lookupHd && deps.accounts.setHd) {
      hd = await deps.lookupHd(token).catch(() => undefined);
      // Never blocks the session (solo Spaces work without it); a failed write just leaves hd unknown.
      if (hd !== undefined) {
        try {
          await deps.accounts.setHd(identity.sub, hd);
        } catch {
          deps.log?.("hd write failed");
          hd = undefined;
        }
      }
    }
    const claims = spacesClaims(userId, identity.email, deps.nowSec());
    const result: SpacesSessionResult = {
      userId: claims.sub as string,
      email: claims.email as string,
      jwt: await signHs256(claims, deps.jwtSecret),
      expiresAt: claims.exp as number,
      ...(hd !== undefined ? { hd } : {}),
    };
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`session failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("session failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Accounts over Supabase's REST and Auth admin APIs with the service key (never shipped in the app).
 * 1. `z8l_spaces_account(sub)` returns the linked auth user id, if any.
 * 2. Otherwise create the Auth user (email confirmed: Google verified it), or find the existing one by
 *    email, and link it with `z8l_spaces_link(sub, email, user)`.
 */
export function supabaseSpacesAccounts(supabaseUrl: string, serviceKey: string, fetchFn: FetchLike = (u, i) => fetch(u, i)): SpacesAccounts {
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
  const rpc = async (name: string, body: unknown): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchFn(`${supabaseUrl}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(body) });
    } catch {
      throw new RelayError(503, "could not reach the database");
    }
    if (!response.ok) throw new RelayError(502, `account store ${response.status}`);
    // Void RPCs (z8l_spaces_set_hd) come back as 204 with an empty body. response.json() throws on that,
    // and the session then drops a Workspace domain it had already verified.
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
  const asId = (value: unknown): string | null => (typeof value === "string" && UUID.test(value) ? value : null);
  return {
    async ensure({ sub, email }) {
      const linked = asId(await rpc("z8l_spaces_account", { p_sub: sub, p_email: email }));
      if (linked) return linked;
      let userId: string | null = null;
      let response: Response;
      try {
        response = await fetchFn(`${supabaseUrl}/auth/v1/admin/users`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            email,
            email_confirm: true,
            app_metadata: { provider: "google", providers: ["google"], z8l: true },
            user_metadata: { google_sub: sub },
          }),
        });
      } catch {
        throw new RelayError(503, "could not reach Supabase Auth");
      }
      if (response.ok) {
        const created = (await response.json()) as { id?: unknown; user?: { id?: unknown } };
        userId = asId(created.id) ?? asId(created.user?.id);
      } else if (response.status === 422 || response.status === 409 || response.status === 400) {
        // Email already has an Auth user (signed up some other way): link that one.
        userId = asId(await rpc("z8l_spaces_user_by_email", { p_email: email }));
      } else {
        throw new RelayError(502, `auth admin ${response.status}`);
      }
      if (!userId) throw new RelayError(502, "could not create the account");
      const final = asId(await rpc("z8l_spaces_link", { p_sub: sub, p_email: email, p_user: userId }));
      if (!final) throw new RelayError(502, "could not link the account");
      return final;
    },
    async setHd(sub, hd) {
      await rpc("z8l_spaces_set_hd", { p_sub: sub, p_hd: hd });
    },
  };
}
