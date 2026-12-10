import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Collaborative Spaces on this Mac, in its own SQLite file (never mail.sqlite): rows teammates shared
 * (pulled from Postgres through RLS), my share state per message, and a bounded cache of decompressed
 * shared bodies. Leaving or losing access to a Space drops all of its rows here.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS rows (
  space_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (space_id, kind, id)
);
CREATE TABLE IF NOT EXISTS cursors (
  space_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (space_id, kind)
);
CREATE TABLE IF NOT EXISTS share_state (
  space_id TEXT NOT NULL,
  msg_key TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, msg_key)
);
CREATE INDEX IF NOT EXISTS share_state_thread ON share_state (space_id, thread_id);
CREATE TABLE IF NOT EXISTS bodies (
  blob_id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  used_at INTEGER NOT NULL
);
`;

export const ROW_KINDS = ["space", "member", "invite", "message", "attachment", "source", "pin", "blob", "activity", "override", "label"] as const;
export type RowKind = (typeof ROW_KINDS)[number];
export const BODY_CACHE_BYTES = 64 * 1024 * 1024;

export type ShareState = { msgKey: string; threadId: string; status: string; reason: string | null; updatedAt: number };

export class SharedSpacesDb {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  put(spaceId: string, kind: RowKind, rows: { id: string; row: unknown }[]): void {
    if (rows.length === 0) return;
    const stmt = this.db.prepare("INSERT INTO rows (space_id, kind, id, json) VALUES (?, ?, ?, ?) ON CONFLICT (space_id, kind, id) DO UPDATE SET json = excluded.json");
    this.tx(() => {
      for (const { id, row } of rows) stmt.run(spaceId, kind, id, JSON.stringify(row));
    });
  }

  /** Replace every row of one kind in one Space (small lists: members, invites, pins, sources, overrides). */
  replace(spaceId: string, kind: RowKind, rows: { id: string; row: unknown }[]): void {
    this.tx(() => {
      this.db.prepare("DELETE FROM rows WHERE space_id = ? AND kind = ?").run(spaceId, kind);
      const stmt = this.db.prepare("INSERT OR REPLACE INTO rows (space_id, kind, id, json) VALUES (?, ?, ?, ?)");
      for (const { id, row } of rows) stmt.run(spaceId, kind, id, JSON.stringify(row));
    });
  }

  remove(spaceId: string, kind: RowKind, ids: string[]): void {
    const stmt = this.db.prepare("DELETE FROM rows WHERE space_id = ? AND kind = ? AND id = ?");
    this.tx(() => {
      for (const id of ids) stmt.run(spaceId, kind, id);
    });
  }

  rows(spaceId: string, kind: RowKind): unknown[] {
    const out: unknown[] = [];
    for (const r of this.db.prepare("SELECT json FROM rows WHERE space_id = ? AND kind = ? ORDER BY id").all(spaceId, kind) as { json: string }[]) {
      try {
        out.push(JSON.parse(r.json));
      } catch {
        // skip a bad row
      }
    }
    return out;
  }

  spaceIds(): string[] {
    return (this.db.prepare("SELECT DISTINCT space_id FROM rows WHERE kind = 'space'").all() as { space_id: string }[]).map((r) => r.space_id);
  }

  /** Everything about a Space on this Mac: rows, cursors, share state. Bodies are keyed by blob, so they go too. */
  dropSpace(spaceId: string): void {
    this.tx(() => {
      const blobIds = (this.db.prepare("SELECT id FROM rows WHERE space_id = ? AND kind = 'blob'").all(spaceId) as { id: string }[]).map((r) => r.id);
      const del = this.db.prepare("DELETE FROM bodies WHERE blob_id = ?");
      for (const id of blobIds) del.run(id);
      this.db.prepare("DELETE FROM rows WHERE space_id = ?").run(spaceId);
      this.db.prepare("DELETE FROM cursors WHERE space_id = ?").run(spaceId);
      this.db.prepare("DELETE FROM share_state WHERE space_id = ?").run(spaceId);
    });
  }

  cursor(spaceId: string, kind: string): string | null {
    const row = this.db.prepare("SELECT value FROM cursors WHERE space_id = ? AND kind = ?").get(spaceId, kind) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setCursor(spaceId: string, kind: string, value: string): void {
    this.db.prepare("INSERT INTO cursors (space_id, kind, value) VALUES (?, ?, ?) ON CONFLICT (space_id, kind) DO UPDATE SET value = excluded.value").run(spaceId, kind, value);
  }

  shareState(spaceId: string, msgKeys: string[]): Map<string, ShareState> {
    const out = new Map<string, ShareState>();
    const stmt = this.db.prepare("SELECT msg_key, thread_id, status, reason, updated_at FROM share_state WHERE space_id = ? AND msg_key = ?");
    for (const key of msgKeys) {
      const r = stmt.get(spaceId, key) as { msg_key: string; thread_id: string; status: string; reason: string | null; updated_at: number } | undefined;
      if (r) out.set(key, { msgKey: r.msg_key, threadId: r.thread_id, status: r.status, reason: r.reason, updatedAt: r.updated_at });
    }
    return out;
  }

  setShareState(spaceId: string, states: ShareState[]): void {
    const stmt = this.db.prepare(
      "INSERT INTO share_state (space_id, msg_key, thread_id, status, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (space_id, msg_key) DO UPDATE SET thread_id = excluded.thread_id, status = excluded.status, reason = excluded.reason, updated_at = excluded.updated_at",
    );
    this.tx(() => {
      for (const s of states) stmt.run(spaceId, s.msgKey, s.threadId, s.status, s.reason, s.updatedAt);
    });
  }

  /** Message keys I committed from these threads (for unshare when a thread leaves the Space). */
  committedKeysOutside(spaceId: string, keepThreads: ReadonlySet<string>): string[] {
    const rows = this.db.prepare("SELECT msg_key, thread_id FROM share_state WHERE space_id = ? AND status = 'committed'").all(spaceId) as { msg_key: string; thread_id: string }[];
    return rows.filter((r) => !keepThreads.has(r.thread_id)).map((r) => r.msg_key);
  }

  forgetShareState(spaceId: string, msgKeys: string[]): void {
    const stmt = this.db.prepare("DELETE FROM share_state WHERE space_id = ? AND msg_key = ?");
    this.tx(() => {
      for (const k of msgKeys) stmt.run(spaceId, k);
    });
  }

  body(blobId: string, nowMs: number): unknown | null {
    const row = this.db.prepare("SELECT json FROM bodies WHERE blob_id = ?").get(blobId) as { json: string } | undefined;
    if (!row) return null;
    this.db.prepare("UPDATE bodies SET used_at = ? WHERE blob_id = ?").run(nowMs, blobId);
    try {
      return JSON.parse(row.json);
    } catch {
      return null;
    }
  }

  putBody(blobId: string, body: unknown, nowMs: number, budget = BODY_CACHE_BYTES): void {
    const json = JSON.stringify(body);
    this.db.prepare("INSERT OR REPLACE INTO bodies (blob_id, json, bytes, used_at) VALUES (?, ?, ?, ?)").run(blobId, json, json.length, nowMs);
    let total = (this.db.prepare("SELECT COALESCE(SUM(bytes), 0) AS n FROM bodies").get() as { n: number }).n;
    if (total <= budget) return;
    for (const r of this.db.prepare("SELECT blob_id, bytes FROM bodies ORDER BY used_at ASC").all() as { blob_id: string; bytes: number }[]) {
      if (total <= budget) break;
      this.db.prepare("DELETE FROM bodies WHERE blob_id = ?").run(r.blob_id);
      total -= r.bytes;
    }
  }

  close(): void {
    this.db.close();
  }

  private tx(work: () => void): void {
    this.db.exec("BEGIN");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
