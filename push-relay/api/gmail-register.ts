// Register endpoint. The app sends its Google token; this verifies it with Google (it must have been issued
// to one of OUR OAuth client ids) and returns an opaque channel id, a one-hour listen token, the watch topic
// and the poll interval. No Redis is touched.
// Env: GOOGLE_OAUTH_CLIENT_IDS, RELAY_HMAC_SECRET, RELAY_JWT_SECRET, GMAIL_WATCH_TOPIC, RELAY_POLL_SECONDS (optional).
import { registerEnv } from "../lib/env.ts";
import { createCertSource, verifyGoogleUser } from "../lib/google.ts";
import { handleRegister } from "../lib/register.ts";

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

export default {
  fetch(request: Request): Promise<Response> {
    const env = registerEnv((name) => process.env[name]);
    const nowSec = () => Math.floor(Date.now() / 1000);
    return handleRegister(request, {
      verifyUser: (token) => verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds: env.allowedClientIds, nowSec: nowSec() }),
      nowSec,
      config: env.config,
      log: (message) => console.log(`[gmail-register] ${message}`),
    });
  },
};
