// Spaces session. The app sends its Google token; this verifies it with Google, finds or creates the
// user's Supabase Auth account (keyed by Google's stable `sub`), and returns a one-hour PostgREST JWT
// for that account. RLS on every Spaces table is `user_id = auth.uid()`.
// Secrets (supabase secrets set): GOOGLE_OAUTH_CLIENT_IDS, RELAY_JWT_SECRET. SUPABASE_URL and the service
// key are injected by Supabase.
import { spacesEnv } from "../_shared/env.ts";
import { createCertSource, fetchGoogleHd, verifyGoogleIdentity } from "../_shared/google.ts";
import { handleSpacesSession, supabaseSpacesAccounts } from "../_shared/spacesSession.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const env = spacesEnv((name) => Deno.env.get(name));
  const nowSec = () => Math.floor(Date.now() / 1000);
  return handleSpacesSession(request, {
    verifyIdentity: (token) => verifyGoogleIdentity(token, { fetch: doFetch, certs }, { allowedClientIds: env.allowedClientIds, nowSec: nowSec() }),
    lookupHd: (token) => fetchGoogleHd(token, doFetch),
    accounts: env.config ? supabaseSpacesAccounts(env.config.supabaseUrl, env.config.serviceKey, doFetch) : null,
    jwtSecret: env.config?.jwtSecret ?? null,
    nowSec,
    log: (message) => console.log(`[spaces-session] ${message}`),
  });
});
