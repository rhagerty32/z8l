// Muse job inbox. z8l opens an inbox with the user's Google token, then POSTs jobs with the inbox key.
// Muse polls GET /watch/<token> (count only) and reads jobs with the same key.
// Secrets: GOOGLE_OAUTH_CLIENT_IDS. SUPABASE_URL and the service key are injected.
import { serviceRoleKey } from "../_shared/env.ts";
import { createCertSource, verifyGoogleIdentity } from "../_shared/google.ts";
import { handleMuseInbox, restMuseStore } from "../_shared/museInbox.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const allowedClientIds = (Deno.env.get("GOOGLE_OAUTH_CLIENT_IDS") ?? Deno.env.get("GOOGLE_CLIENT_ID") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim() ?? "";
  const serviceKey = serviceRoleKey((name) => Deno.env.get(name));
  const ready = allowedClientIds.length > 0 && Boolean(supabaseUrl && serviceKey);
  return handleMuseInbox(request, {
    verifyIdentity: (token) =>
      verifyGoogleIdentity(token, { fetch: doFetch, certs }, { allowedClientIds, nowSec: Math.floor(Date.now() / 1000) }),
    store: ready ? restMuseStore(supabaseUrl, serviceKey!) : null,
    publicBase: supabaseUrl ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/muse-inbox` : null,
    log: (message) => console.log(`[muse-inbox] ${message}`),
  });
});
