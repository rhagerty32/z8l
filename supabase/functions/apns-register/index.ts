// The signed Mac app sends its APNs device token with the user's Google token.
// Secrets: the same ones as gmail-register, plus SUPABASE_URL and the service key (injected).
import { handleApnsRegister } from "../_shared/apnsRegister.ts";
import { registerEnv, serviceRoleKey } from "../_shared/env.ts";
import { createCertSource, verifyGoogleUser } from "../_shared/google.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const read = (name: string) => Deno.env.get(name);
  const env = registerEnv(read);
  const supabaseUrl = read("SUPABASE_URL")?.trim() ?? "";
  const serviceKey = serviceRoleKey(read);
  const nowMs = () => Date.now();
  return handleApnsRegister(request, {
    verifyUser: (token) => verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds: env.allowedClientIds, nowSec: Math.floor(nowMs() / 1000) }),
    nowMs,
    fetch: doFetch,
    store: supabaseUrl && serviceKey ? { supabaseUrl, serviceKey } : null,
    config:
      env.config && supabaseUrl && serviceKey
        ? { hmacSecret: env.config.hmacSecret, store: { supabaseUrl, serviceKey } }
        : null,
    log: (message) => console.log(`[apns-register] ${message}`),
  });
});
