import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  buildQrPayload,
  decodePluginSecrets,
  decodeRecoveryKey,
  decryptPluginSecrets,
  encodePluginSecrets,
  encodeRecoveryKey,
  encryptPluginSecrets,
  keyFingerprint,
  parseQrPayload,
} from "./pluginSyncCrypto.js";

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const NONCE = Uint8Array.from({ length: 12 }, (_, i) => i + 3);
const USER = "3f2a1111-2222-4333-8444-555555555555";

test("fingerprint is the first 16 hex chars of the domain-prefixed hash", () => {
  const fp = keyFingerprint(KEY);
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(fp, keyFingerprint(KEY));
  assert.notEqual(fp, keyFingerprint(Uint8Array.from({ length: 32 }, (_, i) => i + 2)));
});

test("encrypt and decrypt round-trip, and a fresh nonce changes the ciphertext", () => {
  const secrets = { "": "hubspot-token-value" };
  const first = encryptPluginSecrets(KEY, NONCE, USER, "hubspot", 1, secrets);
  const second = encryptPluginSecrets(KEY, randomBytes(12), USER, "hubspot", 1, secrets);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.ciphertext, second.ciphertext);
  assert.deepEqual(decryptPluginSecrets(KEY, { ...first, plugin_id: "hubspot" }, USER), secrets);
});

test("wrong key, changed ciphertext, nonce, user, plugin, or key version fail to decrypt", () => {
  const row = { ...encryptPluginSecrets(KEY, NONCE, USER, "hubspot", 1, { "": "token-value" }), plugin_id: "hubspot" };
  const otherKey = Uint8Array.from({ length: 32 }, () => 9);
  assert.throws(() => decryptPluginSecrets(otherKey, row, USER));
  const tampered = { ...row, ciphertext: `${row.ciphertext.slice(0, -2)}aa` };
  assert.throws(() => decryptPluginSecrets(KEY, tampered, USER));
  assert.throws(() => decryptPluginSecrets(KEY, { ...row, nonce: Buffer.alloc(12, 7).toString("base64") }, USER));
  assert.throws(() => decryptPluginSecrets(KEY, row, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
  assert.throws(() => decryptPluginSecrets(KEY, { ...row, plugin_id: "linear" }, USER));
  assert.throws(() => decryptPluginSecrets(KEY, { ...row, key_version: 2 }, USER));
});

test("plaintext JSON holds Grok bots, Slack sessions, and drops one bot", () => {
  const grok = { default: "mac-bot", bot_7f3: "ios-bot" };
  assert.deepEqual(decodePluginSecrets(encodePluginSecrets(grok)), grok);
  const slack = JSON.stringify({ accessToken: "xoxp", userId: "U1", teamId: "T1", teamName: "Spot", userName: "Ryan" });
  assert.equal(decodePluginSecrets(encodePluginSecrets({ "": slack }))[""], slack);
  const linear = JSON.stringify({ accessToken: "lin", userId: "1", userName: "Ryan", organizationName: "Spot" });
  assert.equal(decodePluginSecrets(encodePluginSecrets({ "": linear }))[""], linear);
  const remaining = { default: grok.default };
  assert.deepEqual(decodePluginSecrets(encodePluginSecrets(remaining)), { default: "mac-bot" });
});

test("recovery key encodes, decodes, and accepts Crockford O/I/L", () => {
  const encoded = encodeRecoveryKey(KEY);
  assert.match(encoded, /^Z8L1(-[0-9A-HJKMNP-TV-Z]{4}){13}$/);
  assert.deepEqual(decodeRecoveryKey(encoded), KEY);
  const messy = encoded.toLowerCase().replace(/-/g, " ");
  assert.deepEqual(decodeRecoveryKey(messy), KEY);
  const withO = encoded.replace(/0/g, "O");
  assert.deepEqual(decodeRecoveryKey(withO), KEY);
  assert.throws(() => decodeRecoveryKey("Z8L1-AAAA"));
  assert.throws(() => decodeRecoveryKey(`${encoded.slice(0, -1)}!`));
});

test("QR payload parses a valid code and rejects bad scheme, version, length, or fingerprint", () => {
  const payload = buildQrPayload(KEY, 2);
  const parsed = parseQrPayload(payload);
  assert.deepEqual(parsed.key, KEY);
  assert.equal(parsed.keyVersion, 2);
  assert.equal(parsed.fingerprint, keyFingerprint(KEY));
  const missingKv = payload.replace(/&kv=2$/, "");
  assert.equal(parseQrPayload(missingKv).keyVersion, 1);
  assert.throws(() => parseQrPayload("https://example.test"));
  assert.throws(() => parseQrPayload(payload.replace("z8l-sync://v1", "z8l-sync://v2")));
  assert.throws(() => parseQrPayload(payload.replace(/k=[^&]+/, "k=abcd")));
  assert.throws(() => parseQrPayload(payload.replace(/fp=[0-9a-f]+/, "fp=0000000000000000")));
});
