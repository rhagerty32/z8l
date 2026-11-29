import { b64urlDecode, b64urlEncode, b64urlJson, fromUtf8, utf8 } from "./b64.ts";
import { RelayError } from "./errors.ts";

export type Jwk = { kty?: string; kid?: string; n?: string; e?: string; alg?: string; use?: string };
export type Claims = Record<string, unknown>;
export type CertSource = (forceRefresh?: boolean) => Promise<Jwk[]>;

export type VerifyOptions = {
  issuers: string[];
  /** The token's `aud` must equal one of these. */
  audiences: string[];
  /** Epoch seconds. */
  now: number;
  skewSec?: number;
};

type Parsed = { header: Claims; payload: Claims; signingInput: string; signature: Uint8Array<ArrayBuffer> };

export function looksLikeJwt(token: string): boolean {
  return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) && token.startsWith("eyJ");
}

function parse(token: string): Parsed {
  const parts = token.split(".");
  if (parts.length !== 3) throw new RelayError(401, "malformed token");
  try {
    const header = JSON.parse(fromUtf8(b64urlDecode(parts[0]))) as Claims;
    const payload = JSON.parse(fromUtf8(b64urlDecode(parts[1]))) as Claims;
    if (typeof header !== "object" || header === null || typeof payload !== "object" || payload === null) {
      throw new Error("not objects");
    }
    return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature: b64urlDecode(parts[2]) };
  } catch {
    throw new RelayError(401, "malformed token");
  }
}

async function rsaVerify(jwk: Jwk, parsed: Parsed): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, parsed.signature, utf8(parsed.signingInput));
}

function audienceMatches(aud: unknown, allowed: string[]): boolean {
  const list = Array.isArray(aud) ? aud : [aud];
  return list.some((item) => typeof item === "string" && allowed.includes(item));
}

/**
 * Verify a Google-signed RS256 JWT: signature against Google's published certs (one refresh when the
 * key id is unknown), then issuer, audience, expiry and not-before. Returns the claims.
 */
export async function verifyGoogleJwt(token: string, certs: CertSource, options: VerifyOptions): Promise<Claims> {
  const parsed = parse(token);
  // Only RS256. This rejects alg "none" and any HS256 token signed with a public value as a "secret".
  if (parsed.header.alg !== "RS256") throw new RelayError(401, "unsupported token algorithm");
  const kid = typeof parsed.header.kid === "string" ? parsed.header.kid : "";
  if (!kid) throw new RelayError(401, "token has no key id");

  let keys = await certs(false);
  let jwk = keys.find((candidate) => candidate.kid === kid);
  if (!jwk) {
    keys = await certs(true);
    jwk = keys.find((candidate) => candidate.kid === kid);
  }
  if (!jwk || jwk.kty !== "RSA") throw new RelayError(401, "unknown signing key");

  let ok = false;
  try {
    ok = await rsaVerify(jwk, parsed);
  } catch {
    ok = false;
  }
  if (!ok) throw new RelayError(401, "bad token signature");

  const { payload } = parsed;
  const skew = options.skewSec ?? 60;
  if (typeof payload.iss !== "string" || !options.issuers.includes(payload.iss)) {
    throw new RelayError(401, "wrong token issuer");
  }
  if (!audienceMatches(payload.aud, options.audiences)) throw new RelayError(401, "wrong token audience");
  if (typeof payload.exp !== "number" || payload.exp + skew < options.now) throw new RelayError(401, "token expired");
  if (typeof payload.nbf === "number" && payload.nbf - skew > options.now) throw new RelayError(401, "token not yet valid");
  if (typeof payload.iat === "number" && payload.iat - skew > options.now) throw new RelayError(401, "token issued in the future");
  return payload;
}

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

/** HS256 JWT, the form Supabase Realtime verifies with the project's JWT secret. */
export async function signHs256(claims: Claims, secret: string): Promise<string> {
  const signingInput = `${b64urlJson({ alg: "HS256", typ: "JWT" })}.${b64urlJson(claims)}`;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), utf8(signingInput));
  return `${signingInput}.${b64urlEncode(new Uint8Array(signature))}`;
}

/** Test and tooling helper: check an HS256 token's signature and expiry. */
export async function verifyHs256(token: string, secret: string, now: number): Promise<Claims> {
  const parsed = parse(token);
  if (parsed.header.alg !== "HS256") throw new RelayError(401, "unsupported token algorithm");
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), parsed.signature, utf8(parsed.signingInput));
  if (!ok) throw new RelayError(401, "bad token signature");
  if (typeof parsed.payload.exp !== "number" || parsed.payload.exp < now) throw new RelayError(401, "token expired");
  return parsed.payload;
}
