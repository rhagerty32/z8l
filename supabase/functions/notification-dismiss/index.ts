// Cross-device notification dismiss. The Mac or iPhone sends its Google token and a thread id.
// The function broadcasts on the same private Gmail Realtime channel, then wakes registered iOS devices.
import { iosApnsEnv, dismissEnv } from "../_shared/env.ts";
import { createCertSource, verifyGoogleUser } from "../_shared/google.ts";
import { handleNotificationDismiss } from "../_shared/notificationDismiss.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const read = (name: string) => Deno.env.get(name);
  const env = dismissEnv(read);
  const nowMs = () => Date.now();
  return handleNotificationDismiss(request, {
    verifyUser: (token) =>
      verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds: env.allowedClientIds, nowSec: Math.floor(nowMs() / 1000) }),
    nowMs,
    fetch: doFetch,
    config: env.config,
    apns: iosApnsEnv(read),
    log: (message) => console.log(`[notification-dismiss] ${message}`),
  });
});
