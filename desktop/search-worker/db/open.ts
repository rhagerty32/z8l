import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { applySchema, SCHEMA_VERSION } from "./schema.ts";
import { readState, writeState } from "./state.ts";
import {
  isSqliteCorruption,
  quarantineSqliteFile,
  sqliteCorruptionError,
  sqliteIntegrityOk,
} from "./recovery.ts";

/** `index-<first 16 hex of sha256(lowercased email)>.sqlite`, one file per Google account. */
export function indexFileName(accountEmail: string): string {
  const hash = createHash("sha256").update(accountEmail.trim().toLowerCase()).digest("hex").slice(0, 16);
  return `index-${hash}.sqlite`;
}

function pragmas(db: DatabaseSync): void {
  db.exec("PRAGMA journal_mode=WAL");
  db.exec("PRAGMA synchronous=NORMAL");
  db.exec("PRAGMA temp_store=MEMORY");
  db.exec("PRAGMA mmap_size=268435456");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec("PRAGMA busy_timeout=2000");
}

/**
 * The indexer's connection: the only writer. Creates and migrates the schema.
 * A corrupt index is quarantined with a timestamp and rebuilt empty (the
 * backfill re-runs because its state is gone) instead of crash-looping the
 * search process on every launch. A newer schema or another account's index
 * is not corruption and still throws, leaving the file untouched.
 */
export function openWriteDb(file: string, accountEmail: string): DatabaseSync {
  if (file === ":memory:") return openWriteDbOnce(file, accountEmail);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    return openWriteDbOnce(file, accountEmail);
  } catch (error) {
    if (!isSqliteCorruption(error)) throw error;
    const quarantined = quarantineSqliteFile(file);
    console.log(
      `[z8l-search] index was corrupt (${error instanceof Error ? error.message : error}); ` +
        `moved to ${quarantined} and rebuilding`,
    );
    return openWriteDbOnce(file, accountEmail);
  }
}

function openWriteDbOnce(file: string, accountEmail: string): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    pragmas(db);
    if (file !== ":memory:" && fs.existsSync(file) && fs.statSync(file).size > 0) {
      if (!sqliteIntegrityOk(db)) throw sqliteCorruptionError("integrity_check failed");
    }
    // Validate before any DDL: a newer schema or another account's index is
    // left byte-for-byte untouched (no migration runs against it).
    const hasState = Boolean(
      db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'index_state'").get(),
    );
    const version = hasState ? Number(readState(db, "schema_version") ?? "0") : 0;
    if (version > SCHEMA_VERSION) throw new Error(`search index schema ${version} is newer than this build (${SCHEMA_VERSION})`);
    const account = accountEmail.trim().toLowerCase();
    const stored = hasState ? readState(db, "account_id") : null;
    if (stored && stored !== account) throw new Error("search index belongs to another account");
    // Schema creation, the pre-v3 vector migration and the version/account
    // stamps commit or roll back together, so a crash mid-upgrade re-runs
    // cleanly on next launch instead of stranding a half-migrated index.
    db.exec("BEGIN IMMEDIATE");
    try {
      applySchema(db);
      if (version < SCHEMA_VERSION) writeState(db, { schema_version: String(SCHEMA_VERSION) });
      if (!stored) writeState(db, { account_id: account });
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* Already rolled back. */
      }
      throw error;
    }
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      /* Already closed. */
    }
    throw error;
  }
}

/** The query thread's connection: read-only, never blocks the writer (WAL). */
export function openReadDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec("PRAGMA query_only=1");
  db.exec("PRAGMA temp_store=MEMORY");
  db.exec("PRAGMA mmap_size=268435456");
  db.exec("PRAGMA busy_timeout=2000");
  return db;
}
