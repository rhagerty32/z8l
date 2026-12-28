import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

/**
 * Device-sync wire protocol v1 — shared constants and message shapes.
 * Implements ~/workspace/z8l-sync-protocol-contract.md exactly; the phone
 * implements the same contract, so field names here are load-bearing.
 */

export const PROTOCOL_VERSION = 1;
export const SNAPSHOT_SCHEMA_VERSION = 1;
export const CHUNK_SIZE = 1_048_576;
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
export const PAIRING_TTL_MS = 5 * 60_000;
export const PAIRING_MAX_ATTEMPTS = 5;
export const CONFIRM_TIMEOUT_MS = 60_000;

export const FRAME_JSON = 0x01;
export const FRAME_ENCRYPTED = 0x02;
export const KIND_JSON = 0x4a; // 'J'
export const KIND_CHUNK = 0x43; // 'C'

export type SyncErrorCode =
  | "bad-token"
  | "expired"
  | "account-mismatch"
  | "unknown-device"
  | "schema"
  | "busy";

export type QrPayload = {
  v: 1;
  deviceId: string;
  /** b64url ephemeral X25519 public key, fresh per pairing attempt. */
  publicKey: string;
  /** b64url 16-byte one-time pairing token. */
  token: string;
  /** "ip:port" LAN addresses the phone can dial. */
  addresses: string[];
  /** sha256 hex of the lowercase account email, first 16 chars. */
  accountHint: string;
  deviceName: string;
  expiresAt: number;
};

export type HelloMessage = {
  t: "hello";
  v: number;
  deviceId: string;
  deviceName: string;
  ephemeralPub: string;
  identityPub: string;
  accountHint?: string;
  /** Pairing hello: HMAC-SHA256(token, ephemeralPub || identityPub). */
  tokenProof?: string;
  /** Reconnect hello (already paired, no QR). */
  paired?: boolean;
  /** Reconnect proof: HMAC(sharedIdentitySecret, ephemeralPub). */
  proof?: string;
};

export type WelcomeMessage = {
  t: "welcome";
  deviceId: string;
  deviceName: string;
  identityPub: string;
  confirmCode: string;
  /**
   * Reconnect only: fresh Mac ephemeral X25519 public key (b64url). The phone
   * derives the session pairing-style — X25519(phoneEphPriv, macEphPub) with
   * salt sha256(macEphPub || phoneEphPub). Pairing welcomes omit it; the QR
   * already carried the Mac ephemeral.
   */
  ephemeralPub?: string;
};

export type ManifestFile = { name: string; bytes: number; sha256: string };
export type ManifestChunk = {
  i: number;
  file: string;
  offset: number;
  plainBytes: number;
  sha256: string;
};
export type ManifestMessage = {
  t: "manifest";
  schemaVersion: number;
  accountHint: string;
  emailCount: number;
  historyId: string;
  files: ManifestFile[];
  chunkSize: number;
  chunks: ManifestChunk[];
};

export type OpType =
  | "read"
  | "unread"
  | "archive"
  | "trash"
  | "star"
  | "unstar"
  | "label-add"
  | "label-remove"
  | "snooze"
  | "todo"
  | "waiting"
  | "draft-edit"
  | "settings";

export const OP_TYPES: readonly OpType[] = [
  "read", "unread", "archive", "trash", "star", "unstar",
  "label-add", "label-remove", "snooze", "todo", "waiting",
  "draft-edit", "settings",
];

/**
 * One op-log entry. `target` is the Gmail thread id for mail ops (stable
 * across devices, unlike the local conversation id), the draft id for
 * draft-edit, and the settings key for settings.
 * Payload conventions: archive {archived}, trash {trashed},
 * label-add/remove {labelId}, snooze {on, until?}, todo {on},
 * waiting {on} (on = still waiting, off = dismissed/done).
 */
export type SyncOp = {
  id: string;
  device: string;
  lamport: number;
  wall: number;
  type: OpType;
  target: string;
  payload: Record<string, unknown>;
};

export function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromB64url(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "base64url"));
}

export function isB64urlBytes(text: unknown, length: number): text is string {
  return typeof text === "string" && fromB64url(text).length === length;
}

/** sha256 hex of the lowercase email, first 16 chars. Empty email -> "". */
export function accountHintFor(email: string | null | undefined): string {
  const normalized = (email ?? "").trim().toLowerCase();
  if (!normalized) return "";
  return bytesToHex(sha256(utf8ToBytes(normalized))).slice(0, 16);
}

export function buildQrPayload(input: Omit<QrPayload, "v">): string {
  const payload: QrPayload = { v: PROTOCOL_VERSION, ...input };
  return JSON.stringify(payload);
}

export function parseQrPayload(text: string): QrPayload | null {
  try {
    const raw = JSON.parse(text) as Partial<QrPayload>;
    if (raw.v !== PROTOCOL_VERSION) return null;
    if (typeof raw.deviceId !== "string" || !raw.deviceId) return null;
    if (!isB64urlBytes(raw.publicKey, 32)) return null;
    if (!isB64urlBytes(raw.token, 16)) return null;
    if (!Array.isArray(raw.addresses) || raw.addresses.some((a) => typeof a !== "string")) return null;
    if (typeof raw.expiresAt !== "number" || !Number.isFinite(raw.expiresAt)) return null;
    return {
      v: PROTOCOL_VERSION,
      deviceId: raw.deviceId,
      publicKey: raw.publicKey,
      token: raw.token,
      addresses: raw.addresses,
      accountHint: typeof raw.accountHint === "string" ? raw.accountHint : "",
      deviceName: typeof raw.deviceName === "string" ? raw.deviceName : "",
      expiresAt: raw.expiresAt,
    };
  } catch {
    return null;
  }
}

export function parseHello(raw: unknown): HelloMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const msg = raw as Record<string, unknown>;
  if (msg.t !== "hello") return null;
  if (typeof msg.deviceId !== "string" || !msg.deviceId) return null;
  if (!isB64urlBytes(msg.ephemeralPub, 32)) return null;
  if (!isB64urlBytes(msg.identityPub, 32)) return null;
  return {
    t: "hello",
    v: typeof msg.v === "number" ? msg.v : 0,
    deviceId: msg.deviceId,
    deviceName: typeof msg.deviceName === "string" ? msg.deviceName.slice(0, 80) : "Phone",
    ephemeralPub: msg.ephemeralPub,
    identityPub: msg.identityPub,
    accountHint: typeof msg.accountHint === "string" ? msg.accountHint : undefined,
    tokenProof: typeof msg.tokenProof === "string" ? msg.tokenProof : undefined,
    paired: msg.paired === true,
    proof: typeof msg.proof === "string" ? msg.proof : undefined,
  };
}

/** Absolute lamport ceiling: a forged/buggy huge clock must not win LWW forever. */
export const MAX_LAMPORT = 1_000_000_000;

export function sanitizeOp(raw: unknown): SyncOp | null {
  if (!raw || typeof raw !== "object") return null;
  const op = raw as Record<string, unknown>;
  if (typeof op.id !== "string" || !op.id || op.id.length > 64) return null;
  if (typeof op.device !== "string" || !op.device || op.device.length > 128) return null;
  if (typeof op.lamport !== "number" || !Number.isInteger(op.lamport) || op.lamport < 0 || op.lamport > MAX_LAMPORT) return null;
  if (typeof op.type !== "string" || !OP_TYPES.includes(op.type as OpType)) return null;
  if (typeof op.target !== "string" || !op.target || op.target.length > 512) return null;
  const payload =
    op.payload && typeof op.payload === "object" && !Array.isArray(op.payload)
      ? (op.payload as Record<string, unknown>)
      : {};
  if (JSON.stringify(payload).length > 65_536) return null;
  return {
    id: op.id,
    device: op.device,
    lamport: op.lamport,
    wall: typeof op.wall === "number" && Number.isFinite(op.wall) ? op.wall : 0,
    type: op.type as OpType,
    target: op.target,
    payload,
  };
}
