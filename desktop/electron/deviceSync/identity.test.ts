import assert from "node:assert/strict";
import test from "node:test";
import type { SecretFileIO } from "../secretFileCore.js";
import { IdentityStore } from "./identity.js";
import { b64url } from "./protocol.js";
import { generateKeyPair } from "./crypto.js";

/** In-memory secret file with a fake "encryption" (prefix) to prove the round-trip. */
function memoryIO(encrypted: boolean): SecretFileIO & { stored: Buffer | null } {
  const io = {
    stored: null as Buffer | null,
    read() {
      return io.stored;
    },
    write(payload: Buffer) {
      io.stored = payload;
    },
    remove() {
      io.stored = null;
    },
    encryptionAvailable: () => encrypted,
    encrypt: (text: string) => Buffer.from(`enc:${text}`, "utf8"),
    decrypt: (raw: Buffer) => {
      const text = raw.toString("utf8");
      if (!text.startsWith("enc:")) throw new Error("not encrypted");
      return text.slice(4);
    },
  };
  return io;
}

test("identity and peers persist across store instances (encrypted)", () => {
  const io = memoryIO(true);
  const first = new IdentityStore(io);
  const peer = {
    deviceId: "phone-1",
    name: "Ryan's iPhone",
    identityPub: b64url(generateKeyPair().pub),
    pairedAt: 100,
    lastSyncAt: null,
  };
  first.upsertPeer(peer);
  assert.ok(io.stored?.toString("utf8").startsWith("enc:"));

  const second = new IdentityStore(io);
  assert.equal(second.deviceId, first.deviceId);
  assert.deepEqual(second.identityKeyPair().pub, first.identityKeyPair().pub);
  assert.deepEqual(second.peers(), [peer]);
  assert.equal(second.peerByIdentityPub(peer.identityPub)?.deviceId, "phone-1");

  second.touchPeer("phone-1", 200);
  assert.equal(new IdentityStore(io).peers()[0]?.lastSyncAt, 200);
  assert.equal(second.removePeer("phone-1"), true);
  assert.equal(second.removePeer("phone-1"), false);
  assert.deepEqual(new IdentityStore(io).peers(), []);
});

test("plain fallback when encryption is unavailable", () => {
  const io = memoryIO(false);
  const store = new IdentityStore(io);
  assert.ok(io.stored);
  const parsed = JSON.parse(io.stored.toString("utf8")) as { deviceId: string };
  assert.equal(parsed.deviceId, store.deviceId);
  assert.equal(new IdentityStore(io).deviceId, store.deviceId);
});
