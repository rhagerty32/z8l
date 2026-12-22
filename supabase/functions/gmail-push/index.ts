// Pub/Sub push endpoint. Gmail -> Pub/Sub topic -> push subscription -> here -> private Realtime channel.
// Secrets (supabase secrets set): PUBSUB_AUDIENCE, PUBSUB_SA_EMAIL, RELAY_HMAC_SECRET.
// Injected by Supabase: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEYS).
import { notifyInboxChange } from "../_shared/apns.ts";
import { decodeApnsPrivateKey, wakeIosForGmail } from "../_shared/iosPush.ts";
import { apnsEnv, googleOauthEnv, iosApnsEnv, pushEnv } from "../_shared/env.ts";
import { RelayError } from "../_shared/errors.ts";
import { createCertSource, verifyPubsubPushToken } from "../_shared/google.ts";
import { handlePush } from "../_shared/push.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const certs = createCertSource((url, init) => fetch(url, init), () => Date.now());

Deno.serve((request) => {
  const read = (name: string) => Deno.env.get(name);
  const env = pushEnv(read);
  const apns = apnsEnv(read);
  const iosApns = iosApnsEnv(read);
  const google = googleOauthEnv(read);
  return handlePush(request, {
    authenticate: async (authorization) => {
      if (!env.auth) throw new RelayError(500, "relay is not configured");
      await verifyPubsubPushToken(authorization, certs, { ...env.auth, nowSec: Math.floor(Date.now() / 1000) });
    },
    fetch: (url, init) => fetch(url, init),
    config: env.config,
    log: (message) => console.log(`[gmail-push] ${message}`),
    afterBroadcast: env.config
      ? async (note) => {
          const fetchFn = (url: string, init?: RequestInit) => fetch(url, init);
          const store = { supabaseUrl: env.config!.supabaseUrl, serviceKey: env.config!.serviceKey };
          if (apns) {
            await notifyInboxChange({
              fetch: fetchFn,
              email: note.emailAddress,
              historyId: note.historyId,
              nowMs: Date.now(),
              hmacSecret: env.config!.hmacSecret,
              store,
              apns,
              google,
              log: (message) => console.log(`[gmail-push] ${message}`),
            });
          }
          const credentials = iosApns
            ? { ...iosApns, privateKey: decodeApnsPrivateKey(iosApns.privateKey) }
            : null;
          await wakeIosForGmail({
            fetch: fetchFn,
            store,
            email: note.emailAddress,
            credentials,
            nowMs: Date.now(),
            log: (message) => console.log(`[gmail-push] ${message}`),
          });
        }
      : undefined,
  });
});
