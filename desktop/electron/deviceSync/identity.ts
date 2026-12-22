import { randomUUID } from "node:crypto";
import { createSecretFile, type SecretFileIO } from "../secretFileCore.js";
import { generateKeyPair, keyPairFromPriv, type KeyPair } from "./crypto.js";
import { b64url, fromB64url, isB64urlBytes } from "./protocol.js";

/**
 * This Mac's device identity (id + long-term X25519 identity keypair) and
 * the paired-peer records. Persisted as one JSON document through the same
 * safeStorage-backed secret-file pattern as plugin secrets: encrypted via
 * macOS Keychain when available, plain 0600 file as the fallback (the
 * secretFileCore behavior). Never in SQLite, never synced.
 */

export type PeerRecord = {
  deviceId: string;
  name: string;
  /** b64url X25519 identity public key. */
  identityPub: string;
  pairedAt: number;
  lastSyncAt: number | null;
};

export type IdentityState = {
  deviceId: string;
  /** b64url X25519 identity private key. */
  identityPriv: string;
  peers: PeerRecord[];
};

function sanitizePeer(raw: unknown): PeerRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const peer = raw as Record<string, unknown>;
  if (typeof peer.deviceId !== "string" || !peer.deviceId) return null;
  if (!isB64urlBytes(peer.identityPub, 32)) return null;
  return {
    deviceId: peer.deviceId,
    name: typeof peer.name === "string" ? peer.name.slice(0, 80) : "Phone",
    identityPub: peer.identityPub,
    pairedAt: typeof peer.pairedAt === "number" ? peer.pairedAt : 0,
    lastSyncAt: typeof peer.lastSyncAt === "number" ? peer.lastSyncAt : null,
  };
}

export class IdentityStore {
  private readonly file: ReturnType<typeof createSecretFile>;
  private state: IdentityState;

  constructor(io: SecretFileIO) {
    this.file = createSecretFile(io);
    this.state = this.load() ?? this.fresh();
  }

  private load(): IdentityState | null {
    try {
      const text = this.file.load();
      if (!text) return null;
      const raw = JSON.parse(text) as Partial<IdentityState>;
      if (typeof raw.deviceId !== "string" || !raw.deviceId) return null;
      if (!isB64urlBytes(raw.identityPriv, 32)) return null;
      const peers = Array.isArray(raw.peers)
        ? raw.peers.map(sanitizePeer).filter((p): p is PeerRecord => p !== null)
        : [];
      return { deviceId: raw.deviceId, identityPriv: raw.identityPriv, peers };
    } catch {
      return null;
    }
  }

  private fresh(): IdentityState {
    const state: IdentityState = {
      deviceId: randomUUID(),
      identityPriv: b64url(generateKeyPair().priv),
      peers: [],
    };
    this.file.save(JSON.stringify(state));
    return state;
  }

  private persist(): void {
    this.file.save(JSON.stringify(this.state));
  }

  get deviceId(): string {
    return this.state.deviceId;
  }

  identityKeyPair(): KeyPair {
    return keyPairFromPriv(fromB64url(this.state.identityPriv));
  }

  peers(): PeerRecord[] {
    return this.state.peers.map((peer) => ({ ...peer }));
  }

  peerByIdentityPub(identityPub: string): PeerRecord | null {
    return this.state.peers.find((peer) => peer.identityPub === identityPub) ?? null;
  }

  upsertPeer(peer: PeerRecord): void {
    const index = this.state.peers.findIndex((p) => p.deviceId === peer.deviceId);
    if (index >= 0) this.state.peers[index] = peer;
    else this.state.peers.push(peer);
    this.persist();
  }

  touchPeer(deviceId: string, at: number): void {
    const peer = this.state.peers.find((p) => p.deviceId === deviceId);
    if (!peer) return;
    peer.lastSyncAt = at;
    this.persist();
  }

  removePeer(deviceId: string): boolean {
    const before = this.state.peers.length;
    this.state.peers = this.state.peers.filter((peer) => peer.deviceId !== deviceId);
    if (this.state.peers.length === before) return false;
    this.persist();
    return true;
  }
}
