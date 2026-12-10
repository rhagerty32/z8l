/**
 * Cloudflare R2 over its S3 API, signed with AWS Signature V4 (WebCrypto only, so it runs in Deno and in
 * `node --test`). Presigned URLs go to the app for the actual bytes; the function itself only makes small
 * signed calls (HEAD, CopyObject, DELETE). The bucket is private: nothing is reachable without a signature.
 * Secrets: R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (supabase secrets set).
 */
import type { EnvReader } from "./env.ts";

export type R2Config = {
  /** e.g. https://<account>.r2.cloudflarestorage.com (path style: /<bucket>/<key>). */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** Virtual-host style (bucket in the host). Only the AWS test vectors use it. */
  virtualHost?: boolean;
};

export function r2Env(env: EnvReader): R2Config | null {
  const get = (name: string) => env(name)?.trim() || null;
  const accountId = get("R2_ACCOUNT_ID");
  const bucket = get("R2_BUCKET");
  const accessKeyId = get("R2_ACCESS_KEY_ID");
  const secretAccessKey = get("R2_SECRET_ACCESS_KEY");
  if (!accountId || !bucket || !accessKeyId || !secretAccessKey) return null;
  if (!/^[0-9a-f]{32}$/i.test(accountId) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) return null;
  return { endpoint: `https://${accountId.toLowerCase()}.r2.cloudflarestorage.com`, bucket, accessKeyId, secretAccessKey, region: "auto" };
}

const enc = new TextEncoder();
const UNSIGNED = "UNSIGNED-PAYLOAD";
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}

/** RFC 3986 encoding as SigV4 wants it; `/` kept in paths. */
export function uriEncode(value: string, keepSlash = false): string {
  let out = "";
  for (const ch of enc.encode(value)) {
    const c = String.fromCharCode(ch);
    if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === "/")) out += c;
    else out += "%" + ch.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

/** Only our own key shapes are ever signed. */
export const R2_KEY = /^(objects\/[0-9a-f-]{36}\/[0-9a-f]{64}\.[1-9][0-9]{0,5}|pinned\/[0-9a-f-]{36}\/[0-9a-f]{64})$/;

function amzDates(nowMs: number): { amzDate: string; day: string } {
  const iso = new Date(nowMs).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { amzDate: iso, day: iso.slice(0, 8) };
}

function target(cfg: R2Config, key: string): { host: string; path: string; url: string } {
  const base = new URL(cfg.endpoint);
  const host = cfg.virtualHost ? `${cfg.bucket}.${base.host}` : base.host;
  const path = cfg.virtualHost ? `/${uriEncode(key, true)}` : `/${uriEncode(cfg.bucket)}/${uriEncode(key, true)}`;
  return { host, path, url: `${base.protocol}//${host}${path}` };
}

async function signature(cfg: R2Config, day: string, stringToSign: string): Promise<string> {
  let k = await hmac(enc.encode(`AWS4${cfg.secretAccessKey}`), day);
  k = await hmac(k, cfg.region);
  k = await hmac(k, "s3");
  k = await hmac(k, "aws4_request");
  return hex(await hmac(k, stringToSign));
}

function canonicalHeaders(headers: Record<string, string>): { names: string; block: string } {
  const entries = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { names: entries.map(([k]) => k).join(";"), block: entries.map(([k, v]) => `${k}:${v}\n`).join("") };
}

export type Presigned = { url: string; method: string; headers: Record<string, string>; expiresAt: number };

/**
 * Query-string presign. Every header in `headers` is signed, so the client must send exactly those values
 * (e.g. Content-Length, x-amz-checksum-sha256, If-None-Match); R2 rejects anything else.
 */
export async function presign(
  cfg: R2Config,
  method: "GET" | "PUT",
  key: string,
  options: { expiresSec: number; nowMs: number; headers?: Record<string, string>; query?: Record<string, string> },
): Promise<Presigned> {
  if (!cfg.virtualHost && !R2_KEY.test(key)) throw new Error("r2 key shape");
  const expires = Math.max(1, Math.min(7 * 24 * 3600, Math.floor(options.expiresSec)));
  const { amzDate, day } = amzDates(options.nowMs);
  const t = target(cfg, key);
  const headers = { host: t.host, ...(options.headers ?? {}) };
  const ch = canonicalHeaders(headers);
  const scope = `${day}/${cfg.region}/s3/aws4_request`;
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": ch.names,
    ...(options.query ?? {}),
  };
  const qs = Object.keys(query)
    .sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(query[k])}`)
    .join("&");
  const canonical = [method, t.path, qs, ch.block, ch.names, UNSIGNED].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");
  const sig = await signature(cfg, day, toSign);
  const sendHeaders = { ...headers } as Record<string, string>;
  delete sendHeaders.host;
  return { url: `${t.url}?${qs}&X-Amz-Signature=${sig}`, method, headers: sendHeaders, expiresAt: Math.floor(options.nowMs / 1000) + expires };
}

/** Header-signed request (HEAD, CopyObject, DELETE) made by the function. Bodies are always empty. */
export async function signRequest(
  cfg: R2Config,
  method: "GET" | "HEAD" | "PUT" | "DELETE",
  key: string,
  options: { nowMs: number; headers?: Record<string, string>; payloadHash?: string },
): Promise<{ url: string; headers: Record<string, string> }> {
  if (!cfg.virtualHost && !R2_KEY.test(key)) throw new Error("r2 key shape");
  const { amzDate, day } = amzDates(options.nowMs);
  const t = target(cfg, key);
  const payloadHash = options.payloadHash ?? EMPTY_SHA256;
  const headers: Record<string, string> = { host: t.host, ...(options.headers ?? {}), "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  const ch = canonicalHeaders(headers);
  const scope = `${day}/${cfg.region}/s3/aws4_request`;
  const canonical = [method, t.path, "", ch.block, ch.names, payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");
  const sig = await signature(cfg, day, toSign);
  const out = { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${ch.names}, Signature=${sig}` };
  delete (out as Record<string, string>).host;
  return { url: t.url, headers: out };
}

export function hexToBase64(hexText: string): string {
  if (!/^[0-9a-f]{64}$/.test(hexText)) throw new Error("sha256 hex");
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hexText.slice(i * 2, i * 2 + 2), 16);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type R2Ops = {
  /** Presigned PUT for one new object: size, checksum and no-overwrite are signed in. */
  presignPut(key: string, size: number, sha256: string): Promise<Presigned>;
  presignGet(key: string): Promise<Presigned>;
  /** True when the object exists with this exact size (and checksum, when R2 returns one). */
  verify(key: string, size: number, sha256: string): Promise<boolean>;
  copy(fromKey: string, toKey: string): Promise<void>;
  remove(key: string): Promise<void>;
};

/** Upload window: a minute plus time for the bytes at a slow 250 KB/s, at most an hour. */
export function putTtlSec(size: number): number {
  return Math.min(3600, 60 + Math.ceil(Math.max(0, size) / 250_000));
}
export const GET_TTL_SEC = 60;

export function r2Ops(cfg: R2Config, fetchFn: FetchLike, nowMs: () => number): R2Ops {
  const call = async (method: "HEAD" | "PUT" | "DELETE", key: string, headers: Record<string, string> = {}) => {
    const signed = await signRequest(cfg, method, key, { nowMs: nowMs(), headers });
    try {
      return await fetchFn(signed.url, { method, headers: signed.headers });
    } catch {
      throw new Error("could not reach storage");
    }
  };
  return {
    presignPut(key, size, sha256) {
      return presign(cfg, "PUT", key, {
        expiresSec: putTtlSec(size),
        nowMs: nowMs(),
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(size),
          "content-disposition": "attachment",
          "if-none-match": "*",
          "x-amz-checksum-sha256": hexToBase64(sha256),
        },
      });
    },
    presignGet(key) {
      return presign(cfg, "GET", key, { expiresSec: GET_TTL_SEC, nowMs: nowMs() });
    },
    async verify(key, size, sha256) {
      const response = await call("HEAD", key, { "x-amz-checksum-mode": "ENABLED" });
      if (!response.ok) return false;
      if (Number(response.headers.get("content-length")) !== size) return false;
      const checksum = response.headers.get("x-amz-checksum-sha256");
      return !checksum || checksum === hexToBase64(sha256);
    },
    async copy(fromKey, toKey) {
      if (!R2_KEY.test(fromKey)) throw new Error("r2 key shape");
      const response = await call("PUT", toKey, { "x-amz-copy-source": `/${uriEncode(cfg.bucket)}/${uriEncode(fromKey, true)}` });
      if (!response.ok) throw new Error(`storage copy ${response.status}`);
      await response.body?.cancel();
    },
    async remove(key) {
      const response = await call("DELETE", key);
      if (!response.ok && response.status !== 404) throw new Error(`storage delete ${response.status}`);
      await response.body?.cancel();
    },
  };
}
