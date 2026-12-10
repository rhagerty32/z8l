import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.ts";
import { readState, writeState } from "./state.ts";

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

/** The indexer's connection: the only writer. Creates and migrates the schema. */
export function openWriteDb(file: string, accountEmail: string): DatabaseSync {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  pragmas(db);
  db.exec(SCHEMA_SQL);
  const version = Number(readState(db, "schema_version") ?? "0");
  if (version > SCHEMA_VERSION) throw new Error(`search index schema ${version} is newer than this build (${SCHEMA_VERSION})`);
  if (version < SCHEMA_VERSION) writeState(db, { schema_version: String(SCHEMA_VERSION) });
  const account = accountEmail.trim().toLowerCase();
  const stored = readState(db, "account_id");
  if (stored && stored !== account) throw new Error("search index belongs to another account");
  if (!stored) writeState(db, { account_id: account });
  return db;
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
