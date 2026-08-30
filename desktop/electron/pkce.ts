import { createHash, randomBytes } from "node:crypto";

function base64Url(buffer: Buffer): string {
  return buffer
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function randomURLSafe(byteCount = 32): string {
  return base64Url(randomBytes(byteCount));
}

export function makePKCE(): { verifier: string; challenge: string } {
  const verifier = randomURLSafe();
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export function decodeBase64Url(value: string): Buffer {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/");
  const pad = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(pad), "base64");
}

export function decodeBase64UrlText(value: string): string {
  return decodeBase64Url(value).toString("utf8");
}
