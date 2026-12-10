import assert from "node:assert/strict";
import test from "node:test";
import { hexToBase64, presign, putTtlSec, r2Env, r2Ops, R2_KEY, signRequest, type R2Config } from "./r2.ts";

// AWS's published SigV4 examples (Amazon S3 API reference, "Authenticating Requests: Using Query Parameters"
// and "Signature Calculations for the Authorization Header: GET Object").
const AWS: R2Config = {
  endpoint: "https://s3.amazonaws.com",
  bucket: "examplebucket",
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  region: "us-east-1",
  virtualHost: true,
};
const AWS_NOW = Date.UTC(2013, 4, 24, 0, 0, 0);

test("presigned GET matches the AWS SigV4 example", async () => {
  const p = await presign(AWS, "GET", "test.txt", { expiresSec: 86400, nowMs: AWS_NOW });
  assert.ok(p.url.startsWith("https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256"));
  assert.ok(p.url.endsWith("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"), p.url);
});

test("header-signed GET with Range matches the AWS example", async () => {
  const s = await signRequest(AWS, "GET", "test.txt", {
    nowMs: AWS_NOW,
    headers: { range: "bytes=0-9" },
    payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  });
  assert.match(s.headers.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

const SPACE = "0b7c1f0e-8f5a-4d1e-9a51-1c2d3e4f5a6b";
const SHA = "a".repeat(64);
const CFG = r2Env((n) => ({ R2_ACCOUNT_ID: "998f2f736851f2970bb88e9c9f4d6253", R2_BUCKET: "z8l-spaces", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" })[n])!;

test("r2Env builds the account endpoint and refuses partial or odd config", () => {
  assert.equal(CFG.endpoint, "https://998f2f736851f2970bb88e9c9f4d6253.r2.cloudflarestorage.com");
  assert.equal(CFG.region, "auto");
  assert.equal(r2Env(() => undefined), null);
  assert.equal(r2Env((n) => ({ R2_ACCOUNT_ID: "nope", R2_BUCKET: "b", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" })[n]), null);
});

test("only our key shapes are signed", async () => {
  assert.ok(R2_KEY.test(`objects/${SPACE}/${SHA}.1`));
  assert.ok(R2_KEY.test(`pinned/${SPACE}/${SHA}`));
  assert.ok(!R2_KEY.test(`objects/${SPACE}/${SHA}`));
  assert.ok(!R2_KEY.test(`../objects/${SPACE}/${SHA}.1`));
  await assert.rejects(presign(CFG, "GET", "secrets.txt", { expiresSec: 60, nowMs: 0 }));
});

test("presigned PUT signs size, checksum, no-overwrite and attachment disposition; path style", async () => {
  const ops = r2Ops(CFG, async () => new Response(null), () => AWS_NOW);
  const p = await ops.presignPut(`objects/${SPACE}/${SHA}.1`, 1_000_000, SHA);
  const url = new URL(p.url);
  assert.equal(url.host, "998f2f736851f2970bb88e9c9f4d6253.r2.cloudflarestorage.com");
  assert.equal(url.pathname, `/z8l-spaces/objects/${SPACE}/${SHA}.1`);
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-disposition;content-length;content-type;host;if-none-match;x-amz-checksum-sha256");
  assert.equal(url.searchParams.get("X-Amz-Expires"), String(putTtlSec(1_000_000)));
  assert.equal(p.headers["content-length"], "1000000");
  assert.equal(p.headers["x-amz-checksum-sha256"], hexToBase64(SHA));
  assert.equal(p.headers["if-none-match"], "*");
  assert.equal(p.headers["content-type"], "application/octet-stream");
});

test("PUT window scales with size, capped at an hour; GET is 60s", async () => {
  assert.equal(putTtlSec(0), 60);
  assert.equal(putTtlSec(52_428_800), 60 + 210);
  assert.equal(putTtlSec(10 ** 12), 3600);
  const ops = r2Ops(CFG, async () => new Response(null), () => AWS_NOW);
  const g = await ops.presignGet(`pinned/${SPACE}/${SHA}`);
  assert.equal(new URL(g.url).searchParams.get("X-Amz-Expires"), "60");
});

test("verify checks existence, exact size and checksum", async () => {
  const head = (status: number, len: string, sum?: string) => async () =>
    new Response(null, { status, headers: { "content-length": len, ...(sum ? { "x-amz-checksum-sha256": sum } : {}) } });
  const key = `objects/${SPACE}/${SHA}.1`;
  assert.equal(await r2Ops(CFG, head(200, "10", hexToBase64(SHA)), () => 0).verify(key, 10, SHA), true);
  assert.equal(await r2Ops(CFG, head(200, "11"), () => 0).verify(key, 10, SHA), false);
  assert.equal(await r2Ops(CFG, head(200, "10", hexToBase64("b".repeat(64))), () => 0).verify(key, 10, SHA), false);
  assert.equal(await r2Ops(CFG, head(404, "0"), () => 0).verify(key, 10, SHA), false);
});

test("copy sends x-amz-copy-source inside the bucket; delete treats 404 as done", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const ops = r2Ops(CFG, async (url, init) => (calls.push({ url, init }), new Response(null, { status: init?.method === "DELETE" ? 404 : 200 })), () => AWS_NOW);
  await ops.copy(`objects/${SPACE}/${SHA}.1`, `pinned/${SPACE}/${SHA}`);
  await ops.remove(`pinned/${SPACE}/${SHA}`);
  const h = calls[0].init?.headers as Record<string, string>;
  assert.equal(h["x-amz-copy-source"], `/z8l-spaces/objects/${SPACE}/${SHA}.1`);
  assert.match(h.authorization, /^AWS4-HMAC-SHA256 Credential=k\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-copy-source;x-amz-date/);
  assert.equal(calls[1].init?.method, "DELETE");
});
