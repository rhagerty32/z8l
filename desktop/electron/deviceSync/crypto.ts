import { randomBytes, timingSafeEqual } from "node:crypto";
import { x25519 } from "@noble/curves/ed25519";
import { chacha20poly1305 } from "@noble/ciphers/chacha";
import { sha256 } from "@noble/hashes/sha256";
import { hmac } from "@noble/hashes/hmac";
import { hkdf } from "@noble/hashes/hkdf";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils";
import { b64url, fromB64url } from "./protocol.js";

/**
 * Handshake crypto, contract-exact:
 *   shared     = X25519(macEphemeralPriv, phoneEphemeralPub)
 *   sessionKey = HKDF-SHA256(shared, salt=sha256(macEphPub||phoneEphPub),
 *                            info="z8l-sync-v1", 32)
 *   direction keys = HKDF-Expand(sessionKey, info="m2p"/"p2m", 32)
 *                    (expand only — sessionKey is already the PRK; no extract)
 *   transcript = sha256(macEphPub || phoneEphPub || macIdentityPub || phoneIdentityPub)
 *   confirmCode = uint32BE(transcript[0..4]) mod 1_000_000, zero-padded, "482 916"
 * Records: nonce(12) || chacha20poly1305 ciphertext, fresh random nonce each.
 */

export type KeyPair = { priv: Uint8Array; pub: Uint8Array };

export function generateKeyPair(): KeyPair {
  // X25519 clamps the scalar internally, so 32 random bytes are a valid key.
  const priv = new Uint8Array(randomBytes(32));
  return { priv, pub: x25519.getPublicKey(priv) };
}

export function keyPairFromPriv(priv: Uint8Array): KeyPair {
  return { priv, pub: x25519.getPublicKey(priv) };
}

export function sharedSecret(priv: Uint8Array, pub: Uint8Array): Uint8Array {
  return x25519.getSharedSecret(priv, pub);
}

/** HMAC-SHA256(tokenBytes, ephemeralPubBytes || identityPubBytes), b64url. */
export function tokenProof(token: Uint8Array, ephemeralPub: Uint8Array, identityPub: Uint8Array): string {
  return b64url(hmac(sha256, token, concatBytes(ephemeralPub, identityPub)));
}

/** Reconnect proof: HMAC(sharedIdentitySecret, ephemeralPub), b64url. */
export function identityProof(sharedIdentitySecret: Uint8Array, ephemeralPub: Uint8Array): string {
  return b64url(hmac(sha256, sharedIdentitySecret, ephemeralPub));
}

export function proofMatches(expectedB64url: string, presented: string | undefined): boolean {
  if (!presented) return false;
  const expected = fromB64url(expectedB64url);
  const actual = fromB64url(presented);
  if (expected.length !== actual.length || expected.length === 0) return false;
  return timingSafeEqual(expected, actual);
}

export type SessionKeys = {
  /** Mac -> phone. */
  m2p: Uint8Array;
  /** Phone -> Mac. */
  p2m: Uint8Array;
  confirmCode: string;
};

/**
 * RFC 5869 HKDF-Expand with SHA-256: T(1) = HMAC(PRK, info || 0x01),
 * T(n) = HMAC(PRK, T(n-1) || info || n). Direction keys use this directly
 * on the session key (which is already a PRK from the full HKDF above).
 */
export function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let previous: Uint8Array = new Uint8Array(0);
  let offset = 0;
  for (let counter = 1; offset < length; counter += 1) {
    previous = hmac(sha256, prk, concatBytes(previous, info, new Uint8Array([counter])));
    const take = Math.min(previous.length, length - offset);
    out.set(previous.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

export function deriveSession(input: {
  shared: Uint8Array;
  macEphemeralPub: Uint8Array;
  phoneEphemeralPub: Uint8Array;
  macIdentityPub: Uint8Array;
  phoneIdentityPub: Uint8Array;
}): SessionKeys {
  const salt = sha256(concatBytes(input.macEphemeralPub, input.phoneEphemeralPub));
  const sessionKey = hkdf(sha256, input.shared, salt, utf8ToBytes("z8l-sync-v1"), 32);
  const m2p = hkdfExpand(sessionKey, utf8ToBytes("m2p"), 32);
  const p2m = hkdfExpand(sessionKey, utf8ToBytes("p2m"), 32);
  const transcript = sha256(
    concatBytes(
      input.macEphemeralPub,
      input.phoneEphemeralPub,
      input.macIdentityPub,
      input.phoneIdentityPub,
    ),
  );
  const value =
    ((transcript[0]! << 24) | (transcript[1]! << 16) | (transcript[2]! << 8) | transcript[3]!) >>> 0;
  const digits = String(value % 1_000_000).padStart(6, "0");
  return { m2p, p2m, confirmCode: `${digits.slice(0, 3)} ${digits.slice(3)}` };
}

/** Encrypt one record plaintext (kind byte + body) for the wire. */
export function encryptRecord(key: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const nonce = new Uint8Array(randomBytes(12));
  const ct = chacha20poly1305(key, nonce).encrypt(plaintext);
  return concatBytes(nonce, ct);
}

/** Decrypt one record. Throws on a bad tag (tamper / wrong key). */
export function decryptRecord(key: Uint8Array, record: Uint8Array): Uint8Array {
  if (record.length < 12 + 16) throw new Error("record too short");
  const nonce = record.subarray(0, 12);
  const ct = record.subarray(12);
  return chacha20poly1305(key, nonce).decrypt(ct);
}
