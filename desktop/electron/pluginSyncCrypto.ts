import { chacha20poly1305 } from "@noble/ciphers/chacha";
import { sha256 } from "@noble/hashes/sha256";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils";

/** Pure E2EE helpers for plugin secret sync. No Electron, no disk, no network. */

export type PluginId = "grok" | "muse" | "hubspot" | "slack" | "linear" | "ticktick" | "gohighlevel";

export const MASTER_KEY_BYTES = 32;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const MAX_SECRET_PLAINTEXT = 16000;
export const FP_DOMAIN = "z8l-plugin-sync-fp-v1:";
export const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export type PluginSecretsPlaintext = {
  v: 1;
  secrets: Record<string, string>;
};

export type EncryptedSecret = {
  ciphertext: string;
  nonce: string;
  key_fingerprint: string;
  key_version: number;
};

export function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export function base64ToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64"));
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function base64UrlToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

export function keyFingerprint(masterKey: Uint8Array): string {
  if (masterKey.length !== MASTER_KEY_BYTES) throw new Error("bad master key");
  const hash = sha256(concatBytes(utf8ToBytes(FP_DOMAIN), masterKey));
  return Buffer.from(hash.subarray(0, 8)).toString("hex");
}

export function pluginSecretAad(userId: string, pluginId: string, keyVersion: number): Uint8Array {
  return utf8ToBytes(`z8l-plugin-secret:v1:${userId.toLowerCase()}:${pluginId}:${keyVersion}`);
}

export function encodePluginSecrets(secrets: Record<string, string>): Uint8Array {
  const body: PluginSecretsPlaintext = { v: 1, secrets };
  const bytes = utf8ToBytes(JSON.stringify(body));
  if (bytes.length === 0 || bytes.length > MAX_SECRET_PLAINTEXT) throw new Error("invalid secret");
  return bytes;
}

export function decodePluginSecrets(bytes: Uint8Array): Record<string, string> {
  const parsed = JSON.parse(Buffer.from(bytes).toString("utf8")) as Partial<PluginSecretsPlaintext>;
  if (parsed.v !== 1 || !parsed.secrets || typeof parsed.secrets !== "object" || Array.isArray(parsed.secrets)) {
    throw new Error("invalid secret");
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed.secrets)) {
    if (typeof value !== "string" || value.length === 0) throw new Error("invalid secret");
    out[name] = value;
  }
  return out;
}

export function encryptPluginSecrets(
  masterKey: Uint8Array,
  nonce: Uint8Array,
  userId: string,
  pluginId: string,
  keyVersion: number,
  secrets: Record<string, string>,
): EncryptedSecret {
  if (masterKey.length !== MASTER_KEY_BYTES) throw new Error("bad master key");
  if (nonce.length !== NONCE_BYTES) throw new Error("bad nonce");
  const plaintext = encodePluginSecrets(secrets);
  const ciphertext = chacha20poly1305(masterKey, nonce, pluginSecretAad(userId, pluginId, keyVersion)).encrypt(plaintext);
  return {
    ciphertext: bytesToBase64(ciphertext),
    nonce: bytesToBase64(nonce),
    key_fingerprint: keyFingerprint(masterKey),
    key_version: keyVersion,
  };
}

export function decryptPluginSecrets(
  masterKey: Uint8Array,
  row: { ciphertext: string; nonce: string; key_fingerprint: string; key_version: number; plugin_id: string },
  userId: string,
): Record<string, string> {
  if (keyFingerprint(masterKey) !== row.key_fingerprint) throw new Error("key mismatch");
  const nonce = base64ToBytes(row.nonce);
  const ciphertext = base64ToBytes(row.ciphertext);
  if (nonce.length !== NONCE_BYTES || ciphertext.length < TAG_BYTES) throw new Error("decrypt failed");
  const plaintext = chacha20poly1305(masterKey, nonce, pluginSecretAad(userId, row.plugin_id, row.key_version)).decrypt(ciphertext);
  return decodePluginSecrets(plaintext);
}

function crockfordValue(char: string): number {
  const mapped = char === "O" ? "0" : char === "I" || char === "L" ? "1" : char;
  return CROCKFORD.indexOf(mapped);
}

export function encodeRecoveryKey(masterKey: Uint8Array): string {
  if (masterKey.length !== MASTER_KEY_BYTES) throw new Error("bad master key");
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of masterKey) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(value >> bits) & 31];
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  if (out.length !== 52) throw new Error("bad recovery key");
  const groups = out.match(/.{4}/g) ?? [];
  return `Z8L1-${groups.join("-")}`;
}

export function decodeRecoveryKey(input: string): Uint8Array {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/^Z8L1/, "");
  if (cleaned.length !== 52) throw new Error("bad recovery key");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const digit = crockfordValue(char);
    if (digit < 0) throw new Error("bad recovery key");
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 255);
    }
  }
  if (bytes.length !== MASTER_KEY_BYTES) throw new Error("bad recovery key");
  if (bits !== 4 || (value & 0b1111) !== 0) throw new Error("bad recovery key");
  return new Uint8Array(bytes);
}

export function buildQrPayload(masterKey: Uint8Array, keyVersion: number): string {
  const fp = keyFingerprint(masterKey);
  return `z8l-sync://v1?k=${bytesToBase64Url(masterKey)}&fp=${fp}&kv=${keyVersion}`;
}

export function parseQrPayload(payload: string): { key: Uint8Array; fingerprint: string; keyVersion: number } {
  let url: URL;
  try {
    url = new URL(payload);
  } catch {
    throw new Error("bad qr");
  }
  const version = url.hostname || url.pathname.replace(/^\//, "");
  if (url.protocol !== "z8l-sync:" || version !== "v1") throw new Error("bad qr");
  const k = url.searchParams.get("k") ?? "";
  const fp = url.searchParams.get("fp") ?? "";
  const kvRaw = url.searchParams.get("kv");
  const keyVersion = kvRaw == null || kvRaw === "" ? 1 : Number(kvRaw);
  if (!Number.isInteger(keyVersion) || keyVersion < 1) throw new Error("bad qr");
  const key = base64UrlToBytes(k);
  if (key.length !== MASTER_KEY_BYTES) throw new Error("bad qr");
  const fingerprint = keyFingerprint(key);
  if (fp !== fingerprint) throw new Error("bad qr");
  return { key, fingerprint, keyVersion };
}
