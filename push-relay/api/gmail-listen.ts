// Listen endpoint. The app asks every `pollSec` seconds with its listen token; one Redis GET answers with the
// newest historyId for that mailbox. No hold, no loop: that is what keeps this inside Vercel Hobby.
// Env: RELAY_JWT_SECRET, RELAY_POLL_SECONDS (optional), RELAY_DISABLED (optional kill switch), Upstash REST url and token.
import { listenEnv } from "../lib/env.ts";
import { handleListen } from "../lib/listen.ts";
import { createRedis } from "../lib/redis.ts";

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);

export default {
  fetch(request: Request): Promise<Response> {
    const env = listenEnv((name) => process.env[name]);
    return handleListen(request, {
      nowSec: () => Math.floor(Date.now() / 1000),
      redis: env.redis ? createRedis(doFetch, env.redis) : null,
      config: env.config,
      disabled: env.disabled,
      log: (message) => console.log(`[gmail-listen] ${message}`),
    });
  },
};
