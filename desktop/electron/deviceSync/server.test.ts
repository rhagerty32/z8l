import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gunzipSync } from "fflate";
import { encodeMissingBitmap } from "./chunks.js";
import {
  decryptRecord,
  deriveSession,
  encryptRecord,
  generateKeyPair,
  identityProof,
  sharedSecret,
  tokenProof,
  type KeyPair,
  type SessionKeys,
} from "./crypto.js";
import { FrameDecoder, encodeEncryptedFrame, encodeJsonFrame } from "./framing.js";
import { IdentityStore } from "./identity.js";
import { OpLog, newUlid } from "./opLog.js";
import { PairingOffer } from "./pairing.js";
import {
  FRAME_ENCRYPTED,
  FRAME_JSON,
  KIND_CHUNK,
  KIND_JSON,
  accountHintFor,
  b64url,
  fromB64url,
  parseQrPayload,
  type ManifestMessage,
  type SyncOp,
} from "./protocol.js";
import { DeviceSyncServer, type PairingEvent } from "./server.js";
import { exportSnapshot } from "./snapshot.js";

/** A minimal phone implementing the contract, to exercise the Mac server end to end. */
class FakePhone {
  identity: KeyPair = generateKeyPair();
  readonly deviceId = "phone-1";
  keys: SessionKeys | null = null;
  macIdentityPub: Uint8Array | null = null;
  private socket: net.Socket;
  private decoder = new FrameDecoder();
  private inbox: { type: number; payload: Uint8Array }[] = [];
  private waiters: (() => void)[] = [];

  private constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => {
      this.inbox.push(...this.decoder.push(chunk));
      for (const wake of this.waiters.splice(0)) wake();
    });
  }

  static connect(port: number): Promise<FakePhone> {
    return new Promise((resolve, reject) => {
      const socket = net.connect(port, "127.0.0.1", () => resolve(new FakePhone(socket)));
      socket.once("error", reject);
    });
  }

  close(): void {
    this.socket.destroy();
  }

  private async nextFrame(): Promise<{ type: number; payload: Uint8Array }> {
    for (;;) {
      const frame = this.inbox.shift();
      if (frame) return frame;
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  async nextPlainJson(): Promise<Record<string, unknown>> {
    const frame = await this.nextFrame();
    assert.equal(frame.type, FRAME_JSON);
    return JSON.parse(new TextDecoder().decode(frame.payload)) as Record<string, unknown>;
  }

  async nextEncrypted(): Promise<{ kind: number; body: Uint8Array }> {
    const frame = await this.nextFrame();
    assert.equal(frame.type, FRAME_ENCRYPTED);
    const plain = decryptRecord(this.keys!.m2p, frame.payload);
    return { kind: plain[0]!, body: plain.subarray(1) };
  }

  async nextEncryptedJson(): Promise<Record<string, unknown>> {
    const { kind, body } = await this.nextEncrypted();
    assert.equal(kind, KIND_JSON);
    return JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
  }

  sendJson(value: unknown): void {
    this.socket.write(encodeJsonFrame(value));
  }

  sendEncryptedJson(value: unknown): void {
    const body = new TextEncoder().encode(JSON.stringify(value));
    const plain = new Uint8Array(1 + body.length);
    plain[0] = KIND_JSON;
    plain.set(body, 1);
    this.socket.write(encodeEncryptedFrame(encryptRecord(this.keys!.p2m, plain)));
  }

  /** Pairing hello from a scanned QR payload. Returns the welcome. */
  async pairHello(qrText: string, email: string): Promise<Record<string, unknown>> {
    const qr = parseQrPayload(qrText)!;
    const ephemeral = generateKeyPair();
    this.sendJson({
      t: "hello",
      v: 1,
      deviceId: this.deviceId,
      deviceName: "Ryan's iPhone",
      ephemeralPub: b64url(ephemeral.pub),
      identityPub: b64url(this.identity.pub),
      accountHint: accountHintFor(email),
      tokenProof: tokenProof(fromB64url(qr.token), ephemeral.pub, this.identity.pub),
    });
    const welcome = await this.nextPlainJson();
    if (welcome.t === "welcome") {
      this.macIdentityPub = fromB64url(welcome.identityPub as string);
      this.keys = deriveSession({
        shared: sharedSecret(ephemeral.priv, fromB64url(qr.publicKey)),
        macEphemeralPub: fromB64url(qr.publicKey),
        phoneEphemeralPub: ephemeral.pub,
        macIdentityPub: this.macIdentityPub,
        phoneIdentityPub: this.identity.pub,
      });
    }
    return welcome;
  }

  /** Reconnect hello for an already-paired phone. Returns the welcome. */
  async reconnectHello(): Promise<Record<string, unknown>> {
    const ephemeral = generateKeyPair();
    const identityShared = sharedSecret(this.identity.priv, this.macIdentityPub!);
    this.sendJson({
      t: "hello",
      v: 1,
      paired: true,
      deviceId: this.deviceId,
      deviceName: "Ryan's iPhone",
      ephemeralPub: b64url(ephemeral.pub),
      identityPub: b64url(this.identity.pub),
      accountHint: accountHintFor("ryan@example.com"),
      proof: identityProof(identityShared, ephemeral.pub),
    });
    const welcome = await this.nextPlainJson();
    if (welcome.t === "welcome") {
      // Pairing-style derivation from the Mac ephemeral in the welcome.
      assert.equal(typeof welcome.ephemeralPub, "string");
      const macEphemeralPub = fromB64url(welcome.ephemeralPub as string);
      this.keys = deriveSession({
        shared: sharedSecret(ephemeral.priv, macEphemeralPub),
        macEphemeralPub,
        phoneEphemeralPub: ephemeral.pub,
        macIdentityPub: this.macIdentityPub!,
        phoneIdentityPub: this.identity.pub,
      });
    }
    return welcome;
  }
}

type Harness = {
  server: DeviceSyncServer;
  identity: IdentityStore;
  opLog: OpLog;
  port: number;
  offer: PairingOffer | null;
  setOffer(offer: PairingOffer | null): void;
  pairingEvents: PairingEvent[];
  appliedOps: SyncOp[];
  dir: string;
};

async function makeHarness(): Promise<Harness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-server-"));
  const mailDbPath = path.join(dir, "mail.sqlite");
  const db = new DatabaseSync(mailDbPath);
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE messages (conversation_id TEXT, id TEXT, pos INTEGER, json TEXT);
    INSERT INTO meta VALUES ('historyID', '999');
    INSERT INTO messages VALUES ('c1', 'm1', 0, '${"x".repeat(3000)}');
  `);
  db.close();
  fs.writeFileSync(path.join(dir, "prefs.json"), JSON.stringify({ uiSettings: {} }));

  let stored: Buffer | null = null;
  const identity = new IdentityStore({
    read: () => stored,
    write: (payload) => {
      stored = payload;
    },
    remove: () => {
      stored = null;
    },
    encryptionAvailable: () => false,
    encrypt: (text) => Buffer.from(text),
    decrypt: (raw) => raw.toString("utf8"),
  });
  const opLog = new OpLog(path.join(dir, "device-sync.sqlite"), identity.deviceId);
  const harness: Harness = {
    server: null as unknown as DeviceSyncServer,
    identity,
    opLog,
    port: 0,
    offer: null,
    setOffer(offer) {
      harness.offer = offer;
    },
    pairingEvents: [],
    appliedOps: [],
    dir,
  };
  harness.server = new DeviceSyncServer({
    identity,
    deviceName: "Ryan's MacBook",
    accountHint: () => accountHintFor("ryan@example.com"),
    pairingOffer: () => harness.offer,
    clearPairingOffer: () => {
      harness.offer = null;
    },
    exportSnapshot: () =>
      exportSnapshot({
        mailDbPath,
        blobsDir: path.join(dir, "blobs"),
        prefsPath: path.join(dir, "prefs.json"),
        contactNotesPath: path.join(dir, "contact-notes.json"),
        stagingParent: dir,
      }),
    opLog,
    applyRemoteOps: async (ops) => { harness.appliedOps.push(...ops); return ops; },
    onPairingEvent: (event) => harness.pairingEvents.push(event),
    onProgress: () => undefined,
    onPeerConnected: () => undefined,
    log: () => undefined,
  });
  harness.port = await harness.server.listen();
  return harness;
}

function qrFor(harness: Harness, offer: PairingOffer): string {
  return offer.qrPayload({
    deviceId: harness.identity.deviceId,
    addresses: [`127.0.0.1:${harness.port}`],
    accountHint: accountHintFor("ryan@example.com"),
    deviceName: "Ryan's MacBook",
  });
}

test("pairing, snapshot transfer, and op exchange end to end", async () => {
  const harness = await makeHarness();
  const phone = await FakePhone.connect(harness.port);
  try {
    // A local op exists before pairing; the phone should receive it after.
    const localOp = harness.opLog.appendLocal("archive", "thread-1", { archived: true });

    const offer = new PairingOffer();
    harness.setOffer(offer);
    const welcome = await phone.pairHello(qrFor(harness, offer), "ryan@example.com");
    assert.equal(welcome.t, "welcome");
    // Confirm code derived independently on the phone matches the Mac's.
    assert.equal(welcome.confirmCode, phone.keys!.confirmCode);
    const confirmEvent = harness.pairingEvents.find((e) => e.phase === "confirm");
    assert.ok(confirmEvent && confirmEvent.phase === "confirm");
    assert.equal(confirmEvent.confirmCode, welcome.confirmCode);

    phone.sendEncryptedJson({ t: "confirm" });
    const manifest = (await phone.nextEncryptedJson()) as unknown as ManifestMessage;
    assert.equal(manifest.t, "manifest");
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.emailCount, 1);
    assert.equal(manifest.historyId, "999");
    assert.deepEqual(manifest.files.map((f) => f.name), ["mail.sqlite", "settings.json"]);
    assert.ok(harness.pairingEvents.some((e) => e.phase === "paired"));
    assert.equal(harness.identity.peers().length, 1);
    assert.equal(harness.offer, null); // token burned

    // Want everything; receive and verify every chunk.
    phone.sendEncryptedJson({
      t: "want",
      bitmap: encodeMissingBitmap(manifest.chunks.length, new Set()),
    });
    const received = new Map<number, Buffer>();
    while (received.size < manifest.chunks.length) {
      const { kind, body } = await phone.nextEncrypted();
      assert.equal(kind, KIND_CHUNK);
      const index = new DataView(body.buffer, body.byteOffset).getUint32(0, false);
      const plain = Buffer.from(gunzipSync(body.subarray(4)));
      assert.equal(createHash("sha256").update(plain).digest("hex"), manifest.chunks[index]!.sha256);
      received.set(index, plain);
    }
    const stream = Buffer.concat(manifest.chunks.map((chunk) => received.get(chunk.i)!));
    let offset = 0;
    for (const file of manifest.files) {
      const bytes = stream.subarray(offset, offset + file.bytes);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, file.name);
      offset += file.bytes;
    }
    phone.sendEncryptedJson({ t: "progress", received: manifest.chunks.length, total: manifest.chunks.length });
    phone.sendEncryptedJson({ t: "snapshot-done" });

    // Mac opens op exchange; phone answers with its vector and one op.
    const opsHello = await phone.nextEncryptedJson();
    assert.equal(opsHello.t, "ops-hello");
    const phoneOp: SyncOp = {
      id: newUlid(),
      device: phone.deviceId,
      lamport: 1,
      wall: Date.now(),
      type: "read",
      target: "thread-2",
      payload: {},
    };
    phone.sendEncryptedJson({ t: "ops-hello", vector: {} });
    phone.sendEncryptedJson({ t: "ops", ops: [phoneOp] });

    const macOps = await phone.nextEncryptedJson();
    assert.equal(macOps.t, "ops");
    assert.deepEqual((macOps.ops as SyncOp[]).map((op) => op.id), [localOp.id]);
    const ack = await phone.nextEncryptedJson();
    assert.equal(ack.t, "ops-ack");
    assert.deepEqual(harness.appliedOps.map((op) => op.id), [phoneOp.id]);
  } finally {
    phone.close();
    harness.server.close();
    harness.opLog.close();
  }
});

test("reconnect with identity proof, resume snapshot subset, unpair", async () => {
  const harness = await makeHarness();
  const phone = await FakePhone.connect(harness.port);
  try {
    const offer = new PairingOffer();
    harness.setOffer(offer);
    await phone.pairHello(qrFor(harness, offer), "ryan@example.com");
    phone.sendEncryptedJson({ t: "confirm" });
    const manifest = (await phone.nextEncryptedJson()) as unknown as ManifestMessage;
    phone.close();
    // Let the server see the disconnect.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const phone2 = await FakePhone.connect(harness.port);
    phone2.identity = phone.identity;
    phone2.macIdentityPub = phone.macIdentityPub;
    try {
      const welcome = await phone2.reconnectHello();
      assert.equal(welcome.t, "welcome");
      const opsHello = await phone2.nextEncryptedJson();
      assert.equal(opsHello.t, "ops-hello");

      // Resume: request the snapshot again, want only the last chunk.
      phone2.sendEncryptedJson({ t: "snapshot-request" });
      const manifest2 = (await phone2.nextEncryptedJson()) as unknown as ManifestMessage;
      assert.equal(manifest2.chunks.length, manifest.chunks.length);
      const present = new Set(manifest2.chunks.map((c) => c.i).slice(0, -1));
      phone2.sendEncryptedJson({
        t: "want",
        bitmap: encodeMissingBitmap(manifest2.chunks.length, present),
      });
      const { kind, body } = await phone2.nextEncrypted();
      assert.equal(kind, KIND_CHUNK);
      const index = new DataView(body.buffer, body.byteOffset).getUint32(0, false);
      assert.equal(index, manifest2.chunks.length - 1);
      phone2.sendEncryptedJson({ t: "snapshot-done" });
      assert.equal((await phone2.nextEncryptedJson()).t, "ops-hello");

      // Phone unpairs itself; Mac drops the peer record.
      phone2.sendEncryptedJson({ t: "unpair" });
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(harness.identity.peers().length, 0);
    } finally {
      phone2.close();
    }
  } finally {
    harness.server.close();
    harness.opLog.close();
  }
});

test("bad token, account mismatch, and unknown device are refused", async () => {
  const harness = await makeHarness();
  try {
    // No pairing open.
    const phone = await FakePhone.connect(harness.port);
    const offer = new PairingOffer();
    const refused = await phone.pairHello(qrFor(harness, offer), "ryan@example.com");
    assert.equal(refused.t, "error");
    assert.equal(refused.code, "bad-token");
    phone.close();

    // Wrong account.
    harness.setOffer(offer);
    const phone2 = await FakePhone.connect(harness.port);
    const mismatch = await phone2.pairHello(qrFor(harness, offer), "someone-else@example.com");
    assert.equal(mismatch.t, "error");
    assert.equal(mismatch.code, "account-mismatch");
    phone2.close();

    // Reconnect from a device the Mac never paired with.
    const phone3 = await FakePhone.connect(harness.port);
    phone3.macIdentityPub = harness.identity.identityKeyPair().pub;
    const unknown = await phone3.reconnectHello();
    assert.equal(unknown.t, "error");
    assert.equal(unknown.code, "unknown-device");
    phone3.close();
  } finally {
    harness.server.close();
    harness.opLog.close();
  }
});
