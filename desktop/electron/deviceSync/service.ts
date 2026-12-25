import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "../atomicFile.js";
import type { SecretFileIO } from "../secretFileCore.js";
import { BonjourAdvertiser } from "./bonjour.js";
import { IdentityStore, type PeerRecord } from "./identity.js";
import { OpLog } from "./opLog.js";
import { registerIntentObserver, type RecordedOp } from "./opsHook.js";
import { PairingOffer } from "./pairing.js";
import { PAIRING_TTL_MS } from "./protocol.js";
import { accountHintFor, type SyncOp } from "./protocol.js";
import { DeviceSyncServer, type PairingEvent, type TransferProgress } from "./server.js";
import { exportSnapshot, type SnapshotPaths } from "./snapshot.js";

/**
 * Device-sync service: owns identity/peers, the op-log, the LAN server, and
 * the pairing offer, and turns main-process mail mutations into ops.
 * Electron edges (safeStorage, paths, broadcast, mail mutations) are
 * injected from main.ts so this stays testable without Electron.
 *
 * Known gaps, by design for v1:
 * - Waiting-dismissed, draft edits, and settings changes live in the
 *   renderer (localStorage), so local changes are not recorded as ops yet.
 *   Incoming waiting/draft-edit/settings ops are stored and surfaced to the
 *   renderer via onRemoteOps for it to apply/refresh.
 * - Bulk mark-query-read bypasses the label outbox, so it records no ops;
 *   Gmail reconciliation covers the phone.
 * - Spam/unspam have no op type in the contract and record nothing.
 */

export type DeviceSyncStatus = {
  deviceId: string;
  deviceName: string;
  peers: PeerRecord[];
  connectedPeerId: string | null;
  pairing: {
    qrPayload: string;
    expiresAt: number;
    confirmCode: string | null;
    peerName: string | null;
  } | null;
  progress: TransferProgress | null;
  lastError: string | null;
};

export type DeviceSyncDeps = {
  userDataDir: string;
  snapshotPaths: SnapshotPaths;
  /** safeStorage-backed IO for the identity file (tokenStore pattern). */
  identityIO: SecretFileIO;
  accountEmail(): string | null;
  /** Apply LWW-winning remote ops; resolves with those that landed. */
  applyRemoteOps(ops: SyncOp[]): Promise<SyncOp[]>;
  /** Every status change, for IPC broadcast to the renderer. */
  onStatus(status: DeviceSyncStatus): void;
  log?(message: string): void;
};

function ipv4Octets(address: string): [number, number, number, number] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets as [number, number, number, number];
}

/** Lower is better. Null means the phone should not try this address. */
export function lanAddressRank(address: string): number | null {
  const octets = ipv4Octets(address);
  if (!octets) return null;
  const [a, b] = octets;
  if (a === 0 || a === 127 || a >= 224) return null;
  if (a === 169 && b === 254) return null;
  if (a === 192 && b === 168) return 0;
  if (a === 10) return 1;
  if (a === 172 && b >= 16 && b <= 31) return 2;
  if (a === 100 && b >= 64 && b <= 127) return 4;
  return 3;
}

/** Reachable LAN IPv4s for the QR, home Wi-Fi first and VPN/link-local last. */
export function pickLanAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[] | undefined>,
  port: number,
): string[] {
  const ranked: Array<{ rank: number; address: string }> = [];
  const seen = new Set<string>();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const family = String(entry.family) === "IPv4" || String(entry.family) === "4";
      if (!family || entry.internal) continue;
      const rank = lanAddressRank(entry.address);
      if (rank === null || seen.has(entry.address)) continue;
      seen.add(entry.address);
      ranked.push({ rank, address: entry.address });
    }
  }
  ranked.sort((left, right) => left.rank - right.rank || left.address.localeCompare(right.address));
  const usable = ranked.some((item) => item.rank < 4) ? ranked.filter((item) => item.rank < 4) : ranked;
  return usable.map((item) => `${item.address}:${port}`);
}

export function lanAddresses(port: number): string[] {
  return pickLanAddresses(os.networkInterfaces(), port);
}

export function defaultDeviceName(): string {
  return os.hostname().replace(/\.local$/i, "") || "Mac";
}

export class DeviceSyncService {
  private readonly identity: IdentityStore;
  private readonly opLog: OpLog;
  private readonly server: DeviceSyncServer;
  private readonly bonjour = new BonjourAdvertiser();
  private readonly deviceName = defaultDeviceName();
  private offer: PairingOffer | null = null;
  private confirmCode: string | null = null;
  private confirmPeerName: string | null = null;
  private progress: TransferProgress | null = null;
  private lastError: string | null = null;
  private started = false;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: DeviceSyncDeps) {
    this.identity = new IdentityStore(deps.identityIO);
    this.opLog = new OpLog(path.join(deps.userDataDir, "device-sync.sqlite"), this.identity.deviceId);
    this.server = new DeviceSyncServer({
      identity: this.identity,
      deviceName: this.deviceName,
      accountHint: () => accountHintFor(this.deps.accountEmail()),
      pairingOffer: () => this.offer,
      clearPairingOffer: () => {
        this.clearOffer();
        this.emitStatus();
      },
      exportSnapshot: () => exportSnapshot(this.deps.snapshotPaths),
      opLog: this.opLog,
      applyRemoteOps: (ops) => this.deps.applyRemoteOps(ops),
      onPairingEvent: (event) => this.handlePairingEvent(event),
      onProgress: (progress) => {
        this.progress = progress;
        this.emitStatus();
      },
      onPeerConnected: () => this.emitStatus(),
      log: (message) => this.log(message),
    });
  }

  private log(message: string): void {
    (this.deps.log ?? ((m: string) => console.log(`[z8l] device-sync: ${m}`)))(message);
  }

  /**
   * Start recording local mutations, and listen if a phone is already
   * paired (so it can reconnect). With no peers the socket stays closed
   * until the user taps Add a phone.
   */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    registerIntentObserver((ops) => this.recordLocalOps(ops));
    // Ops merged but never claimed (apply failed, or quit mid-apply) are
    // retried now; the peer's vector already covers them, so it will
    // not resend.
    const unclaimed = this.opLog.unclaimedWinners();
    if (unclaimed.length > 0) {
      const applied = await this.deps.applyRemoteOps(unclaimed).catch(() => [] as SyncOp[]);
      this.opLog.claimApplied(applied);
    }
    if (this.identity.peers().length > 0) await this.ensureListening();
  }

  stop(): void {
    if (!this.started) return;
    registerIntentObserver(null);
    this.clearOffer();
    this.bonjour.stop();
    this.server.close();
    this.opLog.close();
    this.started = false;
  }

  status(): DeviceSyncStatus {
    return {
      deviceId: this.identity.deviceId,
      deviceName: this.deviceName,
      peers: this.identity.peers(),
      connectedPeerId: this.server.connectedPeer?.deviceId ?? null,
      pairing: this.offer
        ? {
            qrPayload: this.offer.qrPayload({
              deviceId: this.identity.deviceId,
              addresses: lanAddresses(this.server.port),
              accountHint: accountHintFor(this.deps.accountEmail()),
              deviceName: this.deviceName,
            }),
            expiresAt: this.offer.expiresAt,
            confirmCode: this.confirmCode,
            peerName: this.confirmPeerName,
          }
        : null,
      progress: this.progress,
      lastError: this.lastError,
    };
  }

  /** Open a pairing offer and return the QR payload for the renderer. */
  async addPhone(): Promise<DeviceSyncStatus> {
    await this.ensureListening();
    this.clearOffer();
    this.offer = new PairingOffer();
    this.confirmCode = null;
    this.confirmPeerName = null;
    this.lastError = null;
    this.armExpiryTimer();
    this.emitStatus();
    return this.status();
  }

  cancelPairing(): DeviceSyncStatus {
    this.clearOffer();
    this.server.cancelPendingPairing();
    this.maybeStopListening();
    this.emitStatus();
    return this.status();
  }

  unpair(deviceId: string): DeviceSyncStatus {
    this.server.sendUnpair(deviceId);
    this.identity.removePeer(deviceId);
    this.maybeStopListening();
    this.emitStatus();
    return this.status();
  }

  private async ensureListening(): Promise<void> {
    const port = await this.server.listen();
    this.bonjour.start({ deviceName: this.deviceName, deviceId: this.identity.deviceId, port });
  }

  private maybeStopListening(): void {
    if (this.identity.peers().length === 0 && !this.offer) {
      this.bonjour.stop();
      this.server.close();
    }
  }

  private clearOffer(): void {
    this.offer?.burn();
    this.offer = null;
    this.confirmCode = null;
    this.confirmPeerName = null;
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private armExpiryTimer(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      if (!this.offer) return;
      this.lastError = "That pairing code expired. Add a phone again for a new one.";
      this.cancelPairing();
    }, PAIRING_TTL_MS + 40);
    this.expiryTimer.unref?.();
  }

  private recordLocalOps(ops: RecordedOp[]): void {
    const recorded = ops.map((op) => this.opLog.appendLocal(op.type, op.target, op.payload));
    this.server.pushOps(recorded);
  }

  private handlePairingEvent(event: PairingEvent): void {
    if (event.phase === "confirm") {
      this.confirmCode = event.confirmCode;
      this.confirmPeerName = event.peerName;
    } else if (event.phase === "paired") {
      this.confirmCode = null;
      this.confirmPeerName = null;
      this.lastError = null;
      this.log(`paired with ${event.peer.name}`);
    } else {
      this.lastError = event.reason;
      this.confirmCode = null;
      this.confirmPeerName = null;
    }
    this.emitStatus();
  }

  private emitStatus(): void {
    try {
      this.deps.onStatus(this.status());
    } catch {
      /* renderer gone */
    }
  }
}

/**
 * Identity file IO following the tokenStore pattern. `encrypt`/`decrypt`
 * come from Electron safeStorage in main.ts; when encryption is unavailable
 * secretFileCore falls back to a plain file (mode 0600 here), which the
 * Settings UI does not need to surface — same behavior as plugin secrets.
 */
export function identityFileIO(
  filePath: string,
  crypto: {
    encryptionAvailable(): boolean;
    encrypt(text: string): Buffer;
    decrypt(raw: Buffer): string;
  },
): SecretFileIO {
  return {
    read() {
      try {
        return fs.readFileSync(filePath);
      } catch {
        return null;
      }
    },
    write(payload) {
      writeFileAtomic(filePath, payload, 0o600);
    },
    remove() {
      fs.unlinkSync(filePath);
    },
    encryptionAvailable: crypto.encryptionAvailable,
    encrypt: crypto.encrypt,
    decrypt: crypto.decrypt,
  };
}
