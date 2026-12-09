// Typing rooms. The app sends its Google token and the thread's Message-IDs. This verifies the token
// with Google and returns a one-hour Realtime JWT that can send and receive on those opaque rooms only.
// Secrets: the same RELAY_HMAC_SECRET, RELAY_JWT_SECRET, and GOOGLE_OAUTH_CLIENT_IDS as gmail-register.
import { typingEnv } from "../_shared/env.ts";
import { createCertSource, verifyGoogleUser } from "../_shared/google.ts";
import { handleTypingJoin } from "../_shared/typingJoin.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const env = typingEnv((name) => Deno.env.get(name));
  const nowSec = () => Math.floor(Date.now() / 1000);
  return handleTypingJoin(request, {
    verifyUser: (token) => verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds: env.allowedClientIds, nowSec: nowSec() }),
    nowSec,
    config: env.config,
    log: (message) => console.log(`[typing-join] ${message}`),
  });
});
