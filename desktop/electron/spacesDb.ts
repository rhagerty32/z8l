import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Space metadata on this Mac: rules, pins, the private note, backfill cursors, and the Calendar
 * events Spaces matched. Its own SQLite file next to mail.sqlite, so mail storage and the 7-day
 * body rule are untouched. Deleting a Space drops its row. This file never leaves the Mac; Space
 * config (not backfill, events or mail) also syncs to the user's own Supabase rows via spacesCloud.ts.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  pos INTEGER NOT NULL,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  start TEXT NOT NULL,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Large enough for a custom thumbnail data URL and a long note; anything bigger is refused. */
export const MAX_SPACE_JSON = 400_000;
export const MAX_SPACES = 200;

export type SpacesSnapshot = {
  spaces: unknown[];
  events: unknown[];
  calendarDismissed: boolean;
  eventsFetchedAt: number | null;
};

function isSpaceLike(value: unknown): value is { id: string } {
  return Boolean(value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" && (value as { id: string }).id.length <= 80);
}

export class SpacesDb {
  private db: DatabaseSync;

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  load(): SpacesSnapshot {
    const spaces: unknown[] = [];
    for (const row of this.db.prepare("SELECT json FROM spaces ORDER BY pos").all() as { json: string }[]) {
      try {
        spaces.push(JSON.parse(row.json));
      } catch {
        // A bad row is skipped, not fatal.
      }
    }
    const events: unknown[] = [];
    for (const row of this.db.prepare("SELECT json FROM calendar_events ORDER BY start").all() as { json: string }[]) {
      try {
        events.push(JSON.parse(row.json));
      } catch {
        // skip
      }
    }
    const meta = new Map((this.db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    const fetched = Number(meta.get("eventsFetchedAt"));
    return {
      spaces,
      events,
      calendarDismissed: meta.get("calendarDismissed") === "1",
      eventsFetchedAt: Number.isFinite(fetched) && fetched > 0 ? fetched : null,
    };
  }

  /** Replace the Space list. Rows not in `spaces` are deleted, so a deleted Space leaves nothing behind. */
  saveSpaces(spaces: unknown): number {
    if (!Array.isArray(spaces)) throw new Error("spaces must be a list");
    const list = spaces.filter(isSpaceLike).slice(0, MAX_SPACES);
    const rows = list.map((space, pos) => ({ id: space.id, pos, json: JSON.stringify(space) }));
    if (rows.some((row) => row.json.length > MAX_SPACE_JSON)) throw new Error("A Space is too large to save.");
    this.db.exec("BEGIN");
    try {
      this.db.exec("DELETE FROM spaces");
      const insert = this.db.prepare("INSERT INTO spaces (id, pos, json) VALUES (?, ?, ?)");
      for (const row of rows) insert.run(row.id, row.pos, row.json);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return rows.length;
  }

  saveEvents(events: { id: string; start: string }[], fetchedAt: number): void {
    this.db.exec("BEGIN");
    try {
      this.db.exec("DELETE FROM calendar_events");
      const insert = this.db.prepare("INSERT OR REPLACE INTO calendar_events (id, start, json) VALUES (?, ?, ?)");
      for (const event of events) insert.run(event.id, event.start, JSON.stringify(event));
      this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('eventsFetchedAt', ?)").run(String(fetchedAt));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  clearEvents(): void {
    this.db.exec("DELETE FROM calendar_events; DELETE FROM meta WHERE key = 'eventsFetchedAt';");
  }

  setCalendarDismissed(dismissed: boolean): void {
    this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('calendarDismissed', ?)").run(dismissed ? "1" : "0");
  }

  bytes(): number {
    const row = this.db.prepare("SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()").get() as { size?: number } | undefined;
    return Number(row?.size ?? 0);
  }

  close(): void {
    this.db.close();
  }
}
