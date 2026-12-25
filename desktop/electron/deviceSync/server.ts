import net from "node:net";
import { SnapshotChunks, decodeMissingBitmap } from "./chunks.js";
import {
  decryptRecord,
  deriveSession,
  encryptRecord,
  generateKeyPair,
  identityProof,
  proofMatches,
  sharedSecret,
  type SessionKeys,
} from "./crypto.js";
import { FrameDecoder, encodeEncryptedFrame, encodeJsonFrame } from "./framing.js";
import type { IdentityStore, PeerRecord } from "./identity.js";
import type { OpLog } from "./opLog.js";
import type { PairingOffer } from "./pairing.js";
import {
  CHUNK_SIZE,
  CONFIRM_TIMEOUT_MS,
  FRAME_ENCRYPTED,
  FRAME_JSON,
  KIND_CHUNK,
  KIND_JSON,
  PROTOCOL_VERSION,
  SNAPSHOT_SCHEMA_VERSION,
  b64url,
  fromB64url,
  parseHello,
  type HelloMessage,
  type ManifestMessage,
  type SyncErrorCode,
  type SyncOp,
} from "./protocol.js";
import type { SnapshotExport } from "./snapshot.js";

export type TransferProgress = {
  peerDeviceId: string;
  peerName: string;
  /** True while the Mac is still copying the mailbox for the first send. */
  preparing: boolean;
  /** Chunks the phone has confirmed receiving. */
  receivedChunks: number;
  totalChunks: number;
  totalBytes: number;
  emailCount: number;
};

export type PairingEvent =
  | { phase: "confirm"; peerName: string; peerDeviceId: string; confirmCode: string }
  | { phase: "paired"; peer: PeerRecord }
  | { phase: "rejected"; reason: string };

export type DeviceSyncServerDeps = {
  identity: IdentityStore;
  deviceName: string;
  accountHint(): string;
  /** The live pairing offer, if the user clicked Add a phone. */
  pairingOffer(): PairingOffer | null;
  clearPairingOffer(): void;
  exportSnapshot(): SnapshotExport;
  opLog: OpLog;
  /** Apply LWW-winning remote ops; resolves with those that landed. */
  applyRemoteOps(ops: SyncOp[]): Promise<SyncOp[]>;
  onPairingEvent(event: PairingEvent): void;
  onProgress(progress: TransferProgress | null): void;
  onPeerConnected(peer: PeerRecord | null): void;
  log(message: string): void;
};

const HELLO_TIMEOUT_MS = 15_000;

/**
 * LAN TCP server for device sync. One active session at a time (a second
 * hello gets `busy`). Pairing sessions run hello -> welcome -> confirm ->
 * snapshot -> ops exchange; paired reconnects run hello -> welcome -> ops
 * exchange, with an optional snapshot-request (resume) in between.
 */
export class DeviceSyncServer {
  private server: net.Server | null = null;
  private session: Session | null = null;
  port = 0;

  constructor(private readonly deps: DeviceSyncServerDeps) {}

  get listening(): boolean {
    return this.server !== null;
  }

  get connectedPeer(): PeerRecord | null {
    return this.session?.peer ?? null;
  }

  async listen(): Promise<number> {
    if (this.server) return this.port;
    const server = net.createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "0.0.0.0", () => resolve());
    });
    const address = server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
    this.server = server;
    return this.port;
  }

  close(): void {
    this.session?.destroy();
    this.session = null;
    this.server?.close();
    this.server = null;
    this.port = 0;
  }

  /** Push live local ops to the connected peer, if any. */
  pushOps(ops: SyncOp[]): void {
    this.session?.sendOps(ops);
  }

  /** Tell the connected peer we unpaired, then drop it. */
  sendUnpair(deviceId: string): void {
    if (this.session?.peer?.deviceId === deviceId) this.session.sendUnpairAndClose();
  }

  /** Drop a pending (unconfirmed) pairing session, e.g. user cancelled. */
  cancelPendingPairing(): void {
    if (this.session && !this.session.established) this.session.destroy();
  }

  private accept(socket: net.Socket): void {
    socket.setNoDelay(true);
    const session = new Session(socket, this.deps, {
      isBusy: () => this.session !== null && this.session !== session && !this.session.closed,
      onClose: () => {
        if (this.session === session) {
          this.session = null;
          this.deps.onPeerConnected(null);
          this.deps.onProgress(null);
        }
      },
      onEstablished: () => {
        this.session = session;
        this.deps.onPeerConnected(session.peer);
      },
    });
    // Claim the slot at hello time (busy check), not at TCP accept, so a
    // stray port scan does not block a real phone.
    session.onHelloClaim = () => {
      if (!this.session || this.session.closed) this.session = session;
    };
  }
}

type SessionHooks = {
  isBusy(): boolean;
  onClose(): void;
  onEstablished(): void;
};

class Session {
  peer: PeerRecord | null = null;
  established = false;
  closed = false;
  onHelloClaim: (() => void) | null = null;

  private readonly decoder = new FrameDecoder();
  private keys: SessionKeys | null = null;
  private helloSeen = false;
  private pendingPeer: { deviceId: string; name: string; identityPub: string } | null = null;
  private confirmTimer: NodeJS.Timeout | null = null;
  private helloTimer: NodeJS.Timeout;
  private snapshot: { export: SnapshotExport; chunks: SnapshotChunks } | null = null;
  private streaming = false;

  constructor(
    private readonly socket: net.Socket,
    private readonly deps: DeviceSyncServerDeps,
    private readonly hooks: SessionHooks,
  ) {
    this.helloTimer = setTimeout(() => this.destroy(), HELLO_TIMEOUT_MS);
    this.helloTimer.unref?.();
    socket.on("data", (chunk: Buffer) => {
      try {
        for (const frame of this.decoder.push(chunk)) this.handleFrame(frame.type, frame.payload);
      } catch (error) {
        this.deps.log(`frame error: ${error instanceof Error ? error.message : error}`);
        this.destroy();
      }
    });
    socket.on("error", () => this.destroy());
    socket.on("close", () => this.destroy());
  }

  destroy(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.helloTimer);
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    // A pairing that never confirmed burns its token (contract: reject /
    // timeout -> close, token burned). Disconnect mid-confirm counts.
    if (this.pendingPeer && !this.established) {
      const offer = this.deps.pairingOffer();
      if (offer) {
        offer.burn();
        this.deps.clearPairingOffer();
      }
      this.deps.onPairingEvent({ phase: "rejected", reason: "Phone disconnected before confirming." });
    }
    this.snapshot?.export.cleanup();
    this.snapshot = null;
    this.socket.destroy();
    this.hooks.onClose();
  }

  sendOps(ops: SyncOp[]): void {
    if (!this.established || ops.length === 0) return;
    this.sendEncryptedJson({ t: "ops", ops });
  }

  sendUnpairAndClose(): void {
    if (this.established) this.sendEncryptedJson({ t: "unpair" });
    // Give the frame a tick to flush before the socket goes away.
    setTimeout(() => this.destroy(), 50).unref?.();
  }

  private fail(code: SyncErrorCode, message: string): void {
    try {
      if (this.keys) this.sendEncryptedJson({ t: "error", code, message });
      else this.socket.write(encodeJsonFrame({ t: "error", code, message }));
    } catch {
      /* socket already gone */
    }
    setTimeout(() => this.destroy(), 50).unref?.();
  }

  private sendEncryptedJson(value: unknown): void {
    if (!this.keys) return;
    const body = new TextEncoder().encode(JSON.stringify(value));
    const plain = new Uint8Array(1 + body.length);
    plain[0] = KIND_JSON;
    plain.set(body, 1);
    this.socket.write(encodeEncryptedFrame(encryptRecord(this.keys.m2p, plain)));
  }

  private handleFrame(type: number, payload: Uint8Array): void {
    if (!this.helloSeen) {
      if (type !== FRAME_JSON) return this.destroy();
      let raw: unknown;
      try {
        raw = JSON.parse(new TextDecoder().decode(payload));
      } catch {
        return this.destroy();
      }
      const hello = parseHello(raw);
      if (!hello) return this.destroy();
      this.helloSeen = true;
      clearTimeout(this.helloTimer);
      this.handleHello(hello);
      return;
    }
    if (type !== FRAME_ENCRYPTED || !this.keys) return this.destroy();
    let plain: Uint8Array;
    try {
      plain = decryptRecord(this.keys.p2m, payload);
    } catch {
      this.deps.log("record decrypt failed; closing");
      return this.destroy();
    }
    if (plain[0] !== KIND_JSON) return this.destroy();
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(new TextDecoder().decode(plain.subarray(1))) as Record<string, unknown>;
    } catch {
      return this.destroy();
    }
    this.handleMessage(msg);
  }

  private handleHello(hello: HelloMessage): void {
    if (hello.v !== PROTOCOL_VERSION) {
      return this.fail("schema", "Update z8l on both devices, then try again.");
    }
    if (this.hooks.isBusy()) {
      return this.fail("busy", "Another device is syncing with this Mac right now.");
    }
    this.onHelloClaim?.();
    if (hello.paired) this.handleReconnect(hello);
    else this.handlePairingHello(hello);
  }

  private accountMismatch(hello: HelloMessage): boolean {
    const ours = this.deps.accountHint();
    // Signed out here (no hint) or a phone that sends no hint cannot be
    // verified as the same account: refuse rather than export a snapshot
    // or accept ops for an unknown account.
    if (!ours || !hello.accountHint) return true;
    return ours !== hello.accountHint;
  }

  private handlePairingHello(hello: HelloMessage): void {
    const offer = this.deps.pairingOffer();
    if (!offer) return this.fail("bad-token", "No pairing is open on this Mac. Tap Add a phone first.");
    const verdict = offer.verifyHello(hello);
    if (!verdict.ok) {
      if (offer.dead) {
        offer.burn();
        this.deps.clearPairingOffer();
      }
      return this.fail(
        verdict.code,
        verdict.code === "expired"
          ? "That code expired. Generate a new one on your Mac."
          : "That pairing code did not check out.",
      );
    }
    if (this.accountMismatch(hello)) {
      offer.burn();
      this.deps.clearPairingOffer();
      this.deps.onPairingEvent({ phase: "rejected", reason: "Different Google account on the phone." });
      return this.fail("account-mismatch", "Sign into the same Google account on both devices.");
    }
    const identity = this.deps.identity.identityKeyPair();
    const shared = sharedSecret(offer.ephemeral.priv, fromB64url(hello.ephemeralPub));
    this.keys = deriveSession({
      shared,
      macEphemeralPub: offer.ephemeral.pub,
      phoneEphemeralPub: fromB64url(hello.ephemeralPub),
      macIdentityPub: identity.pub,
      phoneIdentityPub: fromB64url(hello.identityPub),
    });
    this.pendingPeer = {
      deviceId: hello.deviceId,
      name: hello.deviceName,
      identityPub: hello.identityPub,
    };
    this.socket.write(
      encodeJsonFrame({
        t: "welcome",
        deviceId: this.deps.identity.deviceId,
        deviceName: this.deps.deviceName,
        identityPub: b64url(identity.pub),
        confirmCode: this.keys.confirmCode,
      }),
    );
    this.deps.onPairingEvent({
      phase: "confirm",
      peerName: hello.deviceName,
      peerDeviceId: hello.deviceId,
      confirmCode: this.keys.confirmCode,
    });
    this.confirmTimer = setTimeout(() => {
      this.deps.onPairingEvent({ phase: "rejected", reason: "Confirmation timed out." });
      this.destroy();
    }, CONFIRM_TIMEOUT_MS);
    this.confirmTimer.unref?.();
  }

  private handleReconnect(hello: HelloMessage): void {
    const peer = this.deps.identity.peerByIdentityPub(hello.identityPub);
    if (!peer || peer.deviceId !== hello.deviceId) {
      return this.fail("unknown-device", "This Mac does not know that device. Pair again from Settings.");
    }
    if (this.accountMismatch(hello)) {
      return this.fail("account-mismatch", "Sign into the same Google account on both devices.");
    }
    const identity = this.deps.identity.identityKeyPair();
    const identityShared = sharedSecret(identity.priv, fromB64url(hello.identityPub));
    const expected = identityProof(identityShared, fromB64url(hello.ephemeralPub));
    if (!proofMatches(expected, hello.proof)) {
      return this.fail("unknown-device", "This Mac does not know that device. Pair again from Settings.");
    }
    // Fresh Mac ephemeral for the reconnect session, exactly like pairing:
    // shared = X25519(macEphPriv, phoneEphPub), salt sha256(macEphPub ||
    // phoneEphPub). The phone learns macEphPub from welcome.ephemeralPub.
    const ephemeral = generateKeyPair();
    const shared = sharedSecret(ephemeral.priv, fromB64url(hello.ephemeralPub));
    this.keys = deriveSession({
      shared,
      macEphemeralPub: ephemeral.pub,
      phoneEphemeralPub: fromB64url(hello.ephemeralPub),
      macIdentityPub: identity.pub,
      phoneIdentityPub: fromB64url(hello.identityPub),
    });
    ephemeral.priv.fill(0);
    this.peer = peer;
    this.established = true;
    this.socket.write(
      encodeJsonFrame({
        t: "welcome",
        deviceId: this.deps.identity.deviceId,
        deviceName: this.deps.deviceName,
        identityPub: b64url(identity.pub),
        confirmCode: this.keys.confirmCode,
        ephemeralPub: b64url(ephemeral.pub),
      }),
    );
    this.hooks.onEstablished();
    this.deps.identity.touchPeer(peer.deviceId, Date.now());
    this.retryUnclaimed();
    this.sendEncryptedJson({ t: "ops-hello", vector: this.deps.opLog.vector() });
  }

  /** Re-apply ops merged earlier whose apply failed or never ran. */
  private retryUnclaimed(): void {
    const unclaimed = this.deps.opLog.unclaimedWinners();
    if (unclaimed.length === 0) return;
    void this.deps
      .applyRemoteOps(unclaimed)
      .then((applied) => this.deps.opLog.claimApplied(applied))
      .catch(() => {});
  }

  private handleMessage(msg: Record<string, unknown>): void {
    switch (msg.t) {
      case "confirm":
        this.handleConfirm();
        break;
      case "snapshot-request":
        if (this.established) void this.startSnapshot();
        break;
      case "want":
        if (this.established && typeof msg.bitmap === "string") {
          void this.streamChunks(msg.bitmap);
        }
        break;
      case "progress":
        if (this.established && this.snapshot && this.peer) {
          this.deps.onProgress({
            peerDeviceId: this.peer.deviceId,
            peerName: this.peer.name,
            preparing: false,
            receivedChunks: typeof msg.received === "number" ? msg.received : 0,
            totalChunks: typeof msg.total === "number" ? msg.total : this.snapshot.chunks.chunks.length,
            totalBytes: this.snapshot.chunks.totalBytes,
            emailCount: this.snapshot.export.emailCount,
          });
        }
        break;
      case "snapshot-done":
        if (this.established && this.peer) {
          this.deps.identity.touchPeer(this.peer.deviceId, Date.now());
          this.deps.onProgress(null);
          this.snapshot?.export.cleanup();
          this.snapshot = null;
          this.sendEncryptedJson({ t: "ops-hello", vector: this.deps.opLog.vector() });
        }
        break;
      case "ops-hello": {
        if (!this.established) break;
        const vector =
          msg.vector && typeof msg.vector === "object" && !Array.isArray(msg.vector)
            ? (msg.vector as Record<string, number>)
            : {};
        const ops = this.deps.opLog.opsSince(vector);
        if (ops.length > 0) this.sendEncryptedJson({ t: "ops", ops });
        break;
      }
      case "ops": {
        if (!this.established || !Array.isArray(msg.ops)) break;
        const winners = this.deps.opLog.mergeRemote(msg.ops, this.peer?.deviceId);
        // Apply first, claim only what landed. The ack still goes out:
        // unclaimed ops are retried from unclaimedWinners(), not resend.
        void (async () => {
          if (winners.length > 0) {
            const applied = await this.deps.applyRemoteOps(winners).catch(() => [] as SyncOp[]);
            this.deps.opLog.claimApplied(applied);
          }
          if (this.peer) this.deps.identity.touchPeer(this.peer.deviceId, Date.now());
          this.sendEncryptedJson({ t: "ops-ack", vector: this.deps.opLog.vector() });
        })();
        break;
      }
      case "ops-ack":
        if (this.peer) this.deps.identity.touchPeer(this.peer.deviceId, Date.now());
        break;
      case "unpair":
        if (this.peer) {
          this.deps.identity.removePeer(this.peer.deviceId);
          this.deps.log(`peer ${this.peer.name} unpaired itself`);
        }
        this.destroy();
        break;
      default:
        break;
    }
  }

  private handleConfirm(): void {
    if (this.established || !this.pendingPeer) return;
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    const offer = this.deps.pairingOffer();
    if (offer) {
      offer.burn();
      this.deps.clearPairingOffer();
    }
    const peer: PeerRecord = {
      deviceId: this.pendingPeer.deviceId,
      name: this.pendingPeer.name,
      identityPub: this.pendingPeer.identityPub,
      pairedAt: Date.now(),
      lastSyncAt: Date.now(),
    };
    this.pendingPeer = null;
    this.peer = peer;
    this.established = true;
    this.deps.identity.upsertPeer(peer);
    this.hooks.onEstablished();
    this.deps.onPairingEvent({ phase: "paired", peer });
    void this.startSnapshot();
  }

  private async startSnapshot(): Promise<void> {
    if (!this.peer || this.snapshot) return;
    this.deps.onProgress({
      peerDeviceId: this.peer.deviceId,
      peerName: this.peer.name,
      preparing: true,
      receivedChunks: 0,
      totalChunks: 0,
      totalBytes: 0,
      emailCount: 0,
    });
    // Let the renderer paint "Preparing" before VACUUM and hashing run.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (this.closed || !this.peer || this.snapshot) return;
    let snapshotExport: SnapshotExport;
    try {
      snapshotExport = this.deps.exportSnapshot();
    } catch (error) {
      this.deps.log(`snapshot export failed: ${error instanceof Error ? error.message : error}`);
      return this.fail("schema", "This Mac could not prepare a snapshot. Try again.");
    }
    if (this.closed || !this.peer) {
      snapshotExport.cleanup();
      return;
    }
    const chunks = new SnapshotChunks(snapshotExport.files);
    this.snapshot = { export: snapshotExport, chunks };
    const manifest: ManifestMessage = {
      t: "manifest",
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      accountHint: this.deps.accountHint(),
      emailCount: snapshotExport.emailCount,
      historyId: snapshotExport.historyId,
      files: chunks.files,
      chunkSize: CHUNK_SIZE,
      chunks: chunks.chunks,
    };
    this.deps.onProgress({
      peerDeviceId: this.peer.deviceId,
      peerName: this.peer.name,
      preparing: false,
      receivedChunks: 0,
      totalChunks: chunks.chunks.length,
      totalBytes: chunks.totalBytes,
      emailCount: snapshotExport.emailCount,
    });
    this.sendEncryptedJson(manifest);
  }

  private async streamChunks(bitmap: string): Promise<void> {
    if (!this.snapshot || !this.keys || this.streaming) return;
    this.streaming = true;
    try {
      const { chunks } = this.snapshot;
      const missing = decodeMissingBitmap(bitmap, chunks.chunks.length);
      for (const i of missing) {
        if (this.closed) return;
        const gz = await chunks.readChunkGzipAsync(i);
        const plain = new Uint8Array(1 + 4 + gz.length);
        plain[0] = KIND_CHUNK;
        new DataView(plain.buffer).setUint32(1, i, false);
        plain.set(gz, 5);
        const frame = encodeEncryptedFrame(encryptRecord(this.keys.m2p, plain));
        if (!this.socket.write(frame)) {
          await new Promise<void>((resolve) => {
            const done = () => resolve();
            this.socket.once("drain", done);
            this.socket.once("close", done);
          });
        }
      }
    } catch (error) {
      this.deps.log(`chunk stream failed: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.streaming = false;
    }
  }
}
