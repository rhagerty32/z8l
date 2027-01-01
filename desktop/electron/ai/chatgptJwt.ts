import crypto from "node:crypto";
import { OAUTH_FETCH_TIMEOUT_MS, fetchTextWithTimeout } from "../fetchTimeout.js";
import { type AiFetch } from "./http.js";
import { AiProviderError } from "./types.js";

export type Jwk = { kid?: string; kty?: string; n?: string; e?: string; crv?: string; x?: string; y?: string };
export type JwkSet = { keys: Jwk[] };

function b64urlJson(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function fetchJwks(jwksUri: string, fetchImpl: AiFetch): Promise<JwkSet> {
  const response = await fetchTextWithTimeout(
    fetchImpl,
    jwksUri,
    { method: "GET" },
    OAUTH_FETCH_TIMEOUT_MS,
    "ChatGPT keys",
  );
  if (!response.ok) {
    throw new AiProviderError("network", "Couldn’t reach ChatGPT sign-in.", "Try again in a moment.");
  }
  try {
    const parsed = JSON.parse(response.text) as JwkSet;
    if (!Array.isArray(parsed.keys)) throw new Error("jwks");
    return parsed;
  } catch {
    throw new AiProviderError("network", "ChatGPT sign-in configuration could not be verified.", "Try again in a moment.");
  }
}

export async function verifyIdToken(input: {
  token: string;
  audience: string;
  nonce: string;
  issuer: string;
  jwks: JwkSet;
  now?: number;
}): Promise<{ sub: string; email: string }> {
  const parts = input.token.split(".");
  if (parts.length !== 3) {
    throw new AiProviderError("unknown", "ChatGPT did not return a verifiable identity.", "Please try signing in again.");
  }
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch {
    throw new AiProviderError("unknown", "ChatGPT did not return a verifiable identity.", "Please try signing in again.");
  }
  const alg = asString(header.alg);
  if (alg !== "RS256" && alg !== "ES256") {
    throw new AiProviderError("unknown", "ChatGPT did not return a verifiable identity.", "Please try signing in again.");
  }
  const kid = asString(header.kid);
  const jwk = input.jwks.keys.find((key) => !kid || (key as { kid?: string }).kid === kid) ?? input.jwks.keys[0];
  if (!jwk) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  let key: crypto.KeyObject;
  try {
    key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");
  const ok =
    alg === "ES256"
      ? crypto.verify("sha256", data, { key, dsaEncoding: "ieee-p1363" }, signature)
      : crypto.verify("sha256", data, key, signature);
  if (!ok) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }

  const now = Math.floor((input.now ?? Date.now()) / 1000);
  const skew = 5;
  if (asString(payload.iss) !== input.issuer) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  const aud = payload.aud;
  const audienceOk = aud === input.audience || (Array.isArray(aud) && aud.includes(input.audience));
  if (!audienceOk) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  const exp = typeof payload.exp === "number" ? payload.exp : 0;
  const iat = typeof payload.iat === "number" ? payload.iat : 0;
  if (!exp || exp + skew < now) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  if (!iat || iat - skew > now) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  if (asString(payload.nonce) !== input.nonce) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  const sub = asString(payload.sub);
  if (!sub) {
    throw new AiProviderError("unknown", "ChatGPT did not return a verifiable identity.", "Please try signing in again.");
  }
  if (payload.sid !== undefined && !asString(payload.sid).trim()) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  return { sub, email: asString(payload.email) };
}
