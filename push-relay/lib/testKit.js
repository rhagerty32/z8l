import { RelayError } from "./errors.js";
import { b64urlEncode, b64urlJson, utf8 } from "./b64.js";
                                    

/** Test-only: a fake Google signing key, tokens signed with it, and a fake `fetch` for Google and Upstash. */

                                                                       

export async function makeKey(kid        )                   {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey))       ;
  return { kid, jwk: { ...jwk, kid }, privateKey: pair.privateKey };
}

export async function signRs256(key         , claims                         , header                          = {})                  {
  const signingInput = `${b64urlJson({ alg: "RS256", typ: "JWT", kid: key.kid, ...header })}.${b64urlJson(claims)}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, utf8(signingInput));
  return `${signingInput}.${b64urlEncode(new Uint8Array(sig))}`;
}

export const NOW_SEC = 1_800_000_000;
export const AUDIENCE = "https://z8l-push-relay.vercel.app/api/gmail-push";
export const SA_EMAIL = "z8l-push@z8l-prod.iam.gserviceaccount.com";
export const CLIENT_ID = "123-abc.apps.googleusercontent.com";

export function pushClaims(overrides                          = {})                          {
  return {
    iss: "https://accounts.google.com",
    aud: AUDIENCE,
    email: SA_EMAIL,
    email_verified: true,
    sub: "1234567890",
    iat: NOW_SEC - 10,
    exp: NOW_SEC + 3000,
    ...overrides,
  };
}

                                                       

/** A fake fetch. `routes` maps a URL prefix to a handler; every call is recorded. */
export function fakeFetch(routes                                                                      ) {
  const calls         = [];
  const fn = async (url        , init              )                    => {
    calls.push({ url, init });
    for (const [prefix, handler] of Object.entries(routes)) {
      if (url.startsWith(prefix)) return handler(init);
    }
    return new Response("not found", { status: 404 });
  };
  return { fn, calls };
}

export function json(body         , status = 200)           {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function pubsubBody(email        , historyId                 )         {
  const data = btoa(JSON.stringify({ emailAddress: email, historyId }));
  return JSON.stringify({ message: { data, messageId: "1" }, subscription: "projects/p/subscriptions/s" });
}

/** An in-memory stand-in for Upstash. Records every command so tests can count them. */
export function fakeRedis(options                           = {}) {
  const store = new Map                ();
  const commands                                = [];
  return {
    store,
    commands,
    redis: {
      async command(args                        )                   {
        commands.push(args);
        if (options.fail?.()) throw new RelayError(503, "Redis refused the command (429)");
        const [name, key, value] = args;
        if (name === "SET") {
          store.set(String(key), String(value));
          return "OK";
        }
        if (name === "GET") return store.get(String(key)) ?? null;
        throw new Error(`unexpected command ${String(name)}`);
      },
    },
  };
}
