// Register endpoint. The app sends its Google token; this verifies it with Google and returns a one-hour
// Realtime JWT that can join only that user's private channel, plus the opaque channel id.
// Secrets (supabase secrets set): GOOGLE_OAUTH_CLIENT_IDS, RELAY_HMAC_SECRET, RELAY_JWT_SECRET, GMAIL_WATCH_TOPIC.
import { registerEnv } from "../_shared/env.ts";
import { createCertSource, verifyGoogleUser } from "../_shared/google.ts";
import { handleRegister } from "../_shared/register.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const env = registerEnv((name) => Deno.env.get(name));
  const nowSec = () => Math.floor(Date.now() / 1000);
  return handleRegister(request, {
    verifyUser: (token) => verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds: env.allowedClientIds, nowSec: nowSec() }),
    nowSec,
    config: env.config,
    log: (message) => console.log(`[gmail-register] ${message}`),
  });
});
