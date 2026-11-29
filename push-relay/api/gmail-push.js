// Pub/Sub push endpoint. Gmail -> Pub/Sub topic -> push subscription (OIDC) -> here -> one Redis SET.
// Env: PUBSUB_AUDIENCE, PUBSUB_SA_EMAIL, RELAY_HMAC_SECRET, plus the Upstash Redis REST url and token.
import { pushEnv } from "../lib/env.js";
import { RelayError } from "../lib/errors.js";
import { createCertSource, verifyPubsubPushToken } from "../lib/google.js";
import { handlePush } from "../lib/push.js";
import { createRedis } from "../lib/redis.js";

const doFetch = (url        , init              ) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

export default {
  fetch(request         )                    {
    const env = pushEnv((name) => process.env[name]);
    return handlePush(request, {
      authenticate: async (authorization) => {
        if (!env.auth) throw new RelayError(500, "relay is not configured");
        await verifyPubsubPushToken(authorization, certs, { ...env.auth, nowSec: Math.floor(Date.now() / 1000) });
      },
      redis: env.redis ? createRedis(doFetch, env.redis) : null,
      config: env.config,
      log: (message) => console.log(`[gmail-push] ${message}`),
    });
  },
};
