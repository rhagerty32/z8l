import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { sanitizeOp, type OpType, type SyncOp } from "./protocol.js";

/**
 * Append-only op-log in its own device-sync.sqlite (never mail.sqlite).
 * Conflict rule: last-writer-wins per (target, field); winner is the higher
 * (lamport, then deviceId lexicographic). Ops are idempotent by id and
 * order-tolerant: a stale op that arrives late is stored but does not win.
 */

const ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A peer clock this far ahead of ours is buggy or forged, not busy. */
export const MAX_LAMPORT_JUMP = 1_000_000;

/** Same user-visible effect, regardless of which device asked. */
export function sameEffect(a: SyncOp, b: SyncOp): boolean {
  if (a.type !== b.type || a.target !== b.target) return false;
  for (const key of ["archived", "trashed", "on", "labelId"]) {
    if (a.payload[key] !== b.payload[key]) return false;
  }
  return true;
}

/** ULID: 48-bit ms timestamp + 80 bits of randomness, Crockford base32. */
export function newUlid(now: number = Date.now(), random: Uint8Array = randomBytes(10)): string {
  let out = "";
  let time = now;
  const timeChars: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    timeChars.unshift(ULID_ALPHABET[time % 32]!);
    time = Math.floor(time / 32);
  }
  out += timeChars.join("");
  // 80 random bits as 16 base32 chars.
  let bits = 0;
  let bitCount = 0;
  let byteIndex = 0;
  for (let i = 0; i < 16; i += 1) {
    while (bitCount < 5) {
      bits = (bits << 8) | (random[byteIndex++] ?? 0);
      bitCount += 8;
    }
    bitCount -= 5;
    out += ULID_ALPHABET[(bits >> bitCount) & 31]!;
  }
  return out;
}

/**
 * The LWW field an op writes. read/unread share "read", archive/trash share
 * "mailbox", star/unstar share "star", each label is its own field.
 */
export function opField(op: Pick<SyncOp, "type" | "payload">): string {
  switch (op.type) {
    case "read":
    case "unread":
      return "read";
    case "archive":
    case "trash":
      return "mailbox";
    case "star":
    case "unstar":
      return "star";
    case "label-add":
    case "label-remove":
      return `label:${typeof op.payload.labelId === "string" ? op.payload.labelId : ""}`;
    case "snooze":
      return "snooze";
    case "todo":
      return "todo";
    case "waiting":
      return "waiting";
    case "draft-edit":
      return "draft";
    case "settings":
      return "settings";
  }
}

/** True when `candidate` beats `current` under (lamport, deviceId) LWW. */
export function opWins(
  candidate: Pick<SyncOp, "lamport" | "device">,
  current: { lamport: number; device: string } | null,
): boolean {
  if (!current) return true;
  if (candidate.lamport !== current.lamport) return candidate.lamport > current.lamport;
  return candidate.device > current.device;
}

export type Vector = Record<string, number>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ops (
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  lamport INTEGER NOT NULL,
  wall INTEGER NOT NULL,
  type TEXT NOT NULL,
  target TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ops_device_lamport ON ops(device, lamport);
CREATE TABLE IF NOT EXISTS field_state (
  target TEXT NOT NULL,
  field TEXT NOT NULL,
  lamport INTEGER NOT NULL,
  device TEXT NOT NULL,
  op_id TEXT NOT NULL,
  PRIMARY KEY (target, field)
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export class OpLog {
  private readonly db: DatabaseSync;
  private lamport: number;

  constructor(
    path: string,
    private readonly deviceId: string,
  ) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    this.db.exec(SCHEMA);
    const row = this.db
      .prepare("SELECT COALESCE(MAX(lamport), 0) AS max FROM ops")
      .get() as { max: number };
    this.lamport = row.max;
  }

  close(): void {
    this.db.close();
  }

  /** Record a local mutation and return the op (for live push to a peer). */
  appendLocal(type: OpType, target: string, payload: Record<string, unknown>): SyncOp {
    this.lamport += 1;
    const op: SyncOp = {
      id: newUlid(),
      device: this.deviceId,
      lamport: this.lamport,
      wall: Date.now(),
      type,
      target,
      payload,
    };
    this.insert(op);
    this.claimField(op);
    return op;
  }

  /**
   * Merge remote ops. Returns ops that win their field and should be
   * applied to local state, but does NOT claim the field yet: the caller
   * applies first, then claimApplied()s the ones that succeeded. Claiming
   * before applying meant a failed/uncached apply was still the LWW
   * winner and redelivery was deduped, losing the phone's change.
   * An op already stored but never claimed (apply failed, or the app
   * quit mid-apply) is returned again. Ops whose effect already is the
   * field state (e.g. trash on an already-trashed thread) are claimed
   * silently and not returned, so they cannot re-trigger destructive
   * paths like delete-forever.
   *
   * `fromDevice`, when given, is the authenticated peer: ops claiming a
   * different device are rejected, and a lamport jump far beyond our
   * clock is rejected so a buggy/forged clock cannot win forever.
   */
  mergeRemote(rawOps: unknown[], fromDevice?: string): SyncOp[] {
    const winners: SyncOp[] = [];
    for (const raw of rawOps) {
      const op = sanitizeOp(raw);
      if (!op) continue;
      if (fromDevice && op.device !== fromDevice) continue;
      if (op.lamport > this.lamport + MAX_LAMPORT_JUMP) continue;
      // Lamport receive rule: never let our clock fall behind a seen op.
      if (op.lamport > this.lamport) this.lamport = op.lamport;
      this.insert(op);
      const current = this.fieldWinner(op.target, opField(op));
      if (current?.opId === op.id) continue; // already claimed/applied
      if (!opWins(op, current)) continue;
      if (current && sameEffect(current.op, op)) {
        this.claimField(op);
        continue;
      }
      winners.push(op);
    }
    return winners;
  }

  /** Claim fields for ops that were successfully applied. */
  claimApplied(ops: readonly SyncOp[]): void {
    for (const op of ops) this.claimField(op);
  }

  /**
   * Stored ops that win their field but were never claimed — apply failed
   * or the app quit between merge and apply. Re-apply these on startup /
   * reconnect instead of losing them (the vector already told the peer
   * we have them, so it will not resend).
   */
  unclaimedWinners(): SyncOp[] {
    const rows = this.db
      .prepare("SELECT id, device, lamport, wall, type, target, payload FROM ops ORDER BY lamport, device, id")
      .all() as { id: string; device: string; lamport: number; wall: number; type: OpType; target: string; payload: string }[];
    const best = new Map<string, SyncOp>();
    for (const row of rows) {
      const op: SyncOp = { ...row, payload: JSON.parse(row.payload) as Record<string, unknown> };
      const field = opField(op);
      const current = this.fieldWinner(op.target, field);
      if (current?.opId === op.id) continue;
      if (!opWins(op, current)) continue;
      if (current && sameEffect(current.op, op)) continue;
      const key = `${op.target}\0${field}`;
      const prev = best.get(key);
      if (!prev || opWins(op, prev)) best.set(key, op);
    }
    return [...best.values()].sort((a, b) => a.lamport - b.lamport);
  }

  private fieldWinner(target: string, field: string): { lamport: number; device: string; opId: string; op: SyncOp } | null {
    const row = this.db
      .prepare(
        `SELECT f.lamport, f.device, f.op_id, o.id, o.wall, o.type, o.payload
         FROM field_state f JOIN ops o ON o.id = f.op_id
         WHERE f.target = ? AND f.field = ?`,
      )
      .get(target, field) as
      | { lamport: number; device: string; op_id: string; id: string; wall: number; type: OpType; payload: string }
      | undefined;
    if (!row) return null;
    return {
      lamport: row.lamport,
      device: row.device,
      opId: row.op_id,
      op: {
        id: row.id,
        device: row.device,
        lamport: row.lamport,
        wall: row.wall,
        type: row.type,
        target,
        payload: JSON.parse(row.payload) as Record<string, unknown>,
      },
    };
  }

  private insert(op: SyncOp): boolean {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO ops (id, device, lamport, wall, type, target, payload) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(op.id, op.device, op.lamport, op.wall, op.type, op.target, JSON.stringify(op.payload));
    return Number(result.changes) > 0;
  }

  /** Claim (target, field) for op if it wins LWW. True when it won. */
  private claimField(op: SyncOp): boolean {
    const field = opField(op);
    const current = this.db
      .prepare("SELECT lamport, device FROM field_state WHERE target = ? AND field = ?")
      .get(op.target, field) as { lamport: number; device: string } | undefined;
    if (!opWins(op, current ?? null)) return false;
    this.db
      .prepare(
        `INSERT INTO field_state (target, field, lamport, device, op_id) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(target, field) DO UPDATE SET lamport = excluded.lamport,
           device = excluded.device, op_id = excluded.op_id`,
      )
      .run(op.target, field, op.lamport, op.device, op.id);
    return true;
  }

  /** Max lamport seen per device — the ops-hello vector. */
  vector(): Vector {
    const rows = this.db
      .prepare("SELECT device, MAX(lamport) AS max FROM ops GROUP BY device")
      .all() as { device: string; max: number }[];
    const out: Vector = {};
    for (const row of rows) out[row.device] = row.max;
    if (!(this.deviceId in out)) out[this.deviceId] = this.lamport;
    return out;
  }

  /** Ops the peer has not seen, given its vector. Oldest first. */
  opsSince(vector: Vector): SyncOp[] {
    const rows = this.db
      .prepare("SELECT id, device, lamport, wall, type, target, payload FROM ops ORDER BY lamport, device, id")
      .all() as {
      id: string; device: string; lamport: number; wall: number;
      type: OpType; target: string; payload: string;
    }[];
    return rows
      .filter((row) => row.lamport > (vector[row.device] ?? 0))
      .map((row) => ({
        id: row.id,
        device: row.device,
        lamport: row.lamport,
        wall: row.wall,
        type: row.type,
        target: row.target,
        payload: JSON.parse(row.payload) as Record<string, unknown>,
      }));
  }

  /** Current winning op for a (target, field), for tests and diagnostics. */
  winner(target: string, field: string): SyncOp | null {
    const row = this.db
      .prepare(
        `SELECT o.id, o.device, o.lamport, o.wall, o.type, o.target, o.payload
         FROM field_state f JOIN ops o ON o.id = f.op_id
         WHERE f.target = ? AND f.field = ?`,
      )
      .get(target, field) as
      | { id: string; device: string; lamport: number; wall: number; type: OpType; target: string; payload: string }
      | undefined;
    if (!row) return null;
    return { ...row, payload: JSON.parse(row.payload) as Record<string, unknown> };
  }
}
