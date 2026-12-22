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
   * Merge remote ops. Returns the ops that won their field and so should be
   * applied to local state; duplicates and LWW losers are stored (or already
   * present) but not returned.
   */
  mergeRemote(rawOps: unknown[]): SyncOp[] {
    const winners: SyncOp[] = [];
    for (const raw of rawOps) {
      const op = sanitizeOp(raw);
      if (!op) continue;
      // Lamport receive rule: never let our clock fall behind a seen op.
      if (op.lamport > this.lamport) this.lamport = op.lamport;
      const inserted = this.insert(op);
      if (!inserted) continue; // idempotent: already have it
      if (this.claimField(op)) winners.push(op);
    }
    return winners;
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
