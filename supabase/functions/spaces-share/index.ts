// Collaborative Spaces share relay. The app calls with its per-user Spaces JWT (from spaces-session);
// Postgres does membership and eligibility, and this hands back short-lived presigned R2 URLs.
// Secrets (supabase secrets set): RELAY_JWT_SECRET, R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, SPACES_SHARE_INGEST_KEY (cron /gc only). SUPABASE_URL and the service key are injected.
import { serviceRoleKey } from "../_shared/env.ts";
import { r2Env, r2Ops } from "../_shared/r2.ts";
import { handleSpacesShare, supabaseShareDb } from "../_shared/spacesShare.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);

Deno.serve((request) => {
  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL")?.trim() || null;
  const serviceKey = serviceRoleKey(env);
  const r2 = r2Env(env);
  return handleSpacesShare(request, {
    jwtSecret: env("RELAY_JWT_SECRET")?.trim() || null,
    ingestKey: env("SPACES_SHARE_INGEST_KEY")?.trim() || null,
    db: supabaseUrl && serviceKey ? supabaseShareDb(supabaseUrl, serviceKey, doFetch) : null,
    r2: r2 ? r2Ops(r2, doFetch, () => Date.now()) : null,
    nowSec: () => Math.floor(Date.now() / 1000),
    log: (message) => console.log(`[spaces-share] ${message}`),
  });
});
