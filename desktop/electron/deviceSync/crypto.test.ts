import assert from "node:assert/strict";
import test from "node:test";
import { sha256 } from "@noble/hashes/sha256";
import { hmac } from "@noble/hashes/hmac";
import { hkdf } from "@noble/hashes/hkdf";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils";
import {
  decryptRecord,
  deriveSession,
  encryptRecord,
  generateKeyPair,
  hkdfExpand,
  identityProof,
  proofMatches,
  sharedSecret,
} from "./crypto.js";

test("hkdfExpand is RFC 5869 expand-only, not a second full HKDF", () => {
  const prk = new Uint8Array(32).fill(0x0b);
  const info = utf8ToBytes("m2p");
  // 32-byte output is exactly T(1) = HMAC(PRK, info || 0x01).
  assert.deepEqual(hkdfExpand(prk, info, 32), hmac(sha256, prk, concatBytes(info, new Uint8Array([1]))));
  // Longer output chains T(2) = HMAC(PRK, T(1) || info || 0x02).
  const long = hkdfExpand(prk, info, 64);
  const t1 = hmac(sha256, prk, concatBytes(info, new Uint8Array([1])));
  assert.deepEqual(long.subarray(0, 32), t1);
  assert.deepEqual(long.subarray(32), hmac(sha256, prk, concatBytes(t1, info, new Uint8Array([2]))));
  // And it differs from full HKDF with the PRK as IKM (the old derivation).
  assert.notDeepEqual(hkdfExpand(prk, info, 32), hkdf(sha256, prk, undefined, info, 32));
});

test("both sides derive identical direction keys and confirm code", () => {
  const macEph = generateKeyPair();
  const phoneEph = generateKeyPair();
  const macId = generateKeyPair();
  const phoneId = generateKeyPair();

  const macSide = deriveSession({
    shared: sharedSecret(macEph.priv, phoneEph.pub),
    macEphemeralPub: macEph.pub,
    phoneEphemeralPub: phoneEph.pub,
    macIdentityPub: macId.pub,
    phoneIdentityPub: phoneId.pub,
  });
  const phoneSide = deriveSession({
    shared: sharedSecret(phoneEph.priv, macEph.pub),
    macEphemeralPub: macEph.pub,
    phoneEphemeralPub: phoneEph.pub,
    macIdentityPub: macId.pub,
    phoneIdentityPub: phoneId.pub,
  });

  assert.deepEqual(macSide.m2p, phoneSide.m2p);
  assert.deepEqual(macSide.p2m, phoneSide.p2m);
  assert.notDeepEqual(macSide.m2p, macSide.p2m);
  assert.equal(macSide.confirmCode, phoneSide.confirmCode);
  assert.match(macSide.confirmCode, /^\d{3} \d{3}$/);
});

test("confirm code changes when either identity key changes (MITM shows)", () => {
  const macEph = generateKeyPair();
  const phoneEph = generateKeyPair();
  const macId = generateKeyPair();
  const phoneId = generateKeyPair();
  const attackerId = generateKeyPair();
  const base = {
    shared: sharedSecret(macEph.priv, phoneEph.pub),
    macEphemeralPub: macEph.pub,
    phoneEphemeralPub: phoneEph.pub,
    macIdentityPub: macId.pub,
  };
  const honest = deriveSession({ ...base, phoneIdentityPub: phoneId.pub });
  const mitm = deriveSession({ ...base, phoneIdentityPub: attackerId.pub });
  assert.notEqual(honest.confirmCode, mitm.confirmCode);
});

test("records round-trip per direction and reject tampering / wrong direction", () => {
  const macEph = generateKeyPair();
  const phoneEph = generateKeyPair();
  const keys = deriveSession({
    shared: sharedSecret(macEph.priv, phoneEph.pub),
    macEphemeralPub: macEph.pub,
    phoneEphemeralPub: phoneEph.pub,
    macIdentityPub: generateKeyPair().pub,
    phoneIdentityPub: generateKeyPair().pub,
  });
  const plain = new TextEncoder().encode("J{\"t\":\"confirm\"}");
  const record = encryptRecord(keys.p2m, plain);
  assert.deepEqual(decryptRecord(keys.p2m, record), plain);
  assert.throws(() => decryptRecord(keys.m2p, record));
  const tampered = new Uint8Array(record);
  tampered[tampered.length - 1]! ^= 1;
  assert.throws(() => decryptRecord(keys.p2m, tampered));
  // Fresh nonce each time: same plaintext encrypts differently.
  assert.notDeepEqual(encryptRecord(keys.p2m, plain), record);
});

test("reconnect identity proof verifies only for the paired identity", () => {
  const macId = generateKeyPair();
  const phoneId = generateKeyPair();
  const phoneEph = generateKeyPair();
  const phoneProof = identityProof(sharedSecret(phoneId.priv, macId.pub), phoneEph.pub);
  const macExpected = identityProof(sharedSecret(macId.priv, phoneId.pub), phoneEph.pub);
  assert.equal(proofMatches(macExpected, phoneProof), true);
  const stranger = generateKeyPair();
  const strangerProof = identityProof(sharedSecret(stranger.priv, macId.pub), phoneEph.pub);
  assert.equal(proofMatches(macExpected, strangerProof), false);
  assert.equal(proofMatches(macExpected, undefined), false);
});
