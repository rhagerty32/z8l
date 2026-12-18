// Trades a Linear loopback code for a user token. The client secret stays in function secrets.
// The caller proves they are a z8l user with their Google access token.
import { createCertSource, verifyGoogleUser } from "../_shared/google.ts";
import { handleLinearOAuth } from "../_shared/linearOAuth.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const doFetch = (url: string, init?: RequestInit) => fetch(url, init);
const certs = createCertSource(doFetch, () => Date.now());

Deno.serve((request) => {
  const env = (name: string) => Deno.env.get(name);
  const allowedClientIds = (env("GOOGLE_OAUTH_CLIENT_IDS")?.trim() || env("GOOGLE_CLIENT_ID")?.trim() || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return handleLinearOAuth(request, {
    clientId: env("LINEAR_CLIENT_ID")?.trim() ?? "",
    clientSecret: env("LINEAR_CLIENT_SECRET")?.trim() ?? "",
    fetch: doFetch,
    verifyUser: (token) =>
      verifyGoogleUser(token, { fetch: doFetch, certs }, { allowedClientIds, nowSec: Math.floor(Date.now() / 1000) }),
  });
});
