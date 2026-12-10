import type { DatabaseSync } from "node:sqlite";

export function readState(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM index_state WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function readAllState(db: DatabaseSync): Record<string, string> {
  const rows = db.prepare("SELECT key, value FROM index_state").all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export function writeState(db: DatabaseSync, values: Record<string, string | undefined>): void {
  const upsert = db.prepare(
    "INSERT INTO index_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const remove = db.prepare("DELETE FROM index_state WHERE key = ?");
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) remove.run(key);
    else upsert.run(key, value);
  }
}
