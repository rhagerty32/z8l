import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/**
 * Corrupt-SQLite recovery. Gmail is the source of truth for mail.sqlite and
 * the search index is derived, so a corrupt file should never brick the app:
 * quarantine it (renamed with a timestamp, never deleted — local-only rows
 * like forks and summaries may still be salvageable by hand) and rebuild.
 * Keep search-worker/db/recovery.ts in step with this file.
 */

/** SQLITE_CORRUPT / SQLITE_NOTADB, or the messages node:sqlite raises for them. */
export function isSqliteCorruption(error: unknown): boolean {
  const candidate = error as { errcode?: unknown; message?: unknown } | null;
  if (candidate?.errcode === 11 || candidate?.errcode === 26) return true;
  const message = typeof candidate?.message === "string" ? candidate.message : String(error ?? "");
  return /not a database|database disk image is malformed|file is encrypted|malformed database|database.*\bcorrupt/i.test(
    message,
  );
}

/** An error the open paths treat as corruption even when SQLite only reported it via integrity_check. */
export function sqliteCorruptionError(detail: string): Error & { errcode: number } {
  const error = new Error(`database disk image is malformed (${detail})`) as Error & { errcode: number };
  error.errcode = 11;
  return error;
}

/** True when `PRAGMA integrity_check` reports the file sound. Throws on a not-a-database file. */
export function sqliteIntegrityOk(db: DatabaseSync): boolean {
  const rows = db.prepare("PRAGMA integrity_check(1)").all() as Record<string, unknown>[];
  if (rows.length !== 1) return false;
  const value = Object.values(rows[0] ?? {})[0];
  return value === "ok";
}

/**
 * Move a corrupt database (and its WAL sidecars) aside with a timestamp.
 * Returns the quarantine path for the main file.
 */
export function quarantineSqliteFile(file: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  let target = `${file}.corrupt-${stamp}`;
  for (let n = 2; fs.existsSync(target); n += 1) target = `${file}.corrupt-${stamp}-${n}`;
  fs.renameSync(file, target);
  for (const suffix of ["-wal", "-shm"]) {
    try {
      fs.renameSync(`${file}${suffix}`, `${target}${suffix}`);
    } catch {
      /* Sidecars exist only while a write was pending. */
    }
  }
  return target;
}
