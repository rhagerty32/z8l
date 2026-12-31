import type { DatabaseSync } from "node:sqlite";
import type { InviteRsvp, MessageInvite } from "./types.js";

/**
 * Calendar invite tables in mail.sqlite. They sit outside the message JSON, so the 7-day body cull
 * never touches them, and a parsed invite survives any re-sync of its message.
 *
 * - calendar_invites: one parsed .ics per Gmail message (indexed by UID and start time).
 * - invite_scan: every message the scanner looked at, invite or not, so a non-invite is never
 *   fetched twice.
 * - invite_rsvp: the user's answer per event, from Google Calendar or sent from z8l.
 */
export const INVITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS calendar_invites (
  gmail_message_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  gmail_thread_id TEXT NOT NULL DEFAULT '',
  uid TEXT NOT NULL,
  recurrence_id TEXT NOT NULL DEFAULT '',
  sequence INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL,
  dtstamp INTEGER,
  start_utc INTEGER NOT NULL,
  end_utc INTEGER NOT NULL,
  json TEXT NOT NULL,
  parsed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calendar_invites_uid ON calendar_invites(uid, recurrence_id);
CREATE INDEX IF NOT EXISTS calendar_invites_start ON calendar_invites(start_utc);
CREATE INDEX IF NOT EXISTS calendar_invites_conversation ON calendar_invites(conversation_id);
CREATE TABLE IF NOT EXISTS invite_scan (
  gmail_message_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL,
  scanned_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS invite_scan_conversation ON invite_scan(conversation_id);
CREATE TABLE IF NOT EXISTS invite_rsvp (
  uid TEXT NOT NULL,
  recurrence_id TEXT NOT NULL DEFAULT '',
  response TEXT NOT NULL,
  source TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (uid, recurrence_id)
);
`;

/**
 * - invite: parsed and stored in calendar_invites.
 * - none: fetched and read, no usable VEVENT. Never fetched again.
 * - error: the fetch or parse failed in a way a retry will not fix right away (404, bad part).
 *   Normal scans skip it like `none`; the activation backfill gives it one more look.
 */
export type InviteScanResult = "invite" | "none" | "error";
export type RsvpSource = "calendar" | "z8l";

export type StoredInvite = {
  gmailMessageID: string;
  conversationID: string;
  gmailThreadID: string;
  invite: MessageInvite;
};

const CHUNK = 200;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

function readInvite(json: string): MessageInvite | null {
  try {
    const value = JSON.parse(json) as MessageInvite;
    return value && typeof value.uid === "string" && typeof value.startMs === "number" ? value : null;
  } catch {
    return null;
  }
}

function isRsvp(value: string): value is InviteRsvp {
  return value === "accepted" || value === "declined" || value === "tentative";
}

export class InviteStore {
  constructor(private readonly db: DatabaseSync) {}

  put(row: StoredInvite, now: number): void {
    const { invite } = row;
    this.db
      .prepare(
        `INSERT INTO calendar_invites (gmail_message_id, conversation_id, gmail_thread_id, uid, recurrence_id, sequence, method, dtstamp, start_utc, end_utc, json, parsed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(gmail_message_id) DO UPDATE SET
           conversation_id = excluded.conversation_id, gmail_thread_id = excluded.gmail_thread_id, uid = excluded.uid,
           recurrence_id = excluded.recurrence_id, sequence = excluded.sequence, method = excluded.method,
           dtstamp = excluded.dtstamp, start_utc = excluded.start_utc, end_utc = excluded.end_utc,
           json = excluded.json, parsed_at = excluded.parsed_at`,
      )
      .run(
        row.gmailMessageID,
        row.conversationID,
        row.gmailThreadID,
        invite.uid,
        invite.recurrenceId ?? "",
        invite.sequence,
        invite.method,
        invite.dtstampMs ?? null,
        invite.startMs,
        invite.endMs,
        JSON.stringify(invite),
        now,
      );
    this.markScanned([{ gmailMessageID: row.gmailMessageID, conversationID: row.conversationID }], "invite", now);
  }

  /** Parsed invites for these Gmail message ids. */
  forMessages(gmailMessageIDs: readonly string[]): Map<string, StoredInvite> {
    const out = new Map<string, StoredInvite>();
    for (const chunk of chunks([...new Set(gmailMessageIDs)].filter(Boolean))) {
      const rows = this.db
        .prepare(
          `SELECT gmail_message_id, conversation_id, gmail_thread_id, json FROM calendar_invites WHERE gmail_message_id IN (${chunk.map(() => "?").join(",")})`,
        )
        .all(...chunk) as { gmail_message_id: string; conversation_id: string; gmail_thread_id: string; json: string }[];
      for (const r of rows) {
        const invite = readInvite(r.json);
        if (invite) out.set(r.gmail_message_id, { gmailMessageID: r.gmail_message_id, conversationID: r.conversation_id, gmailThreadID: r.gmail_thread_id, invite });
      }
    }
    return out;
  }

  /** Invites parsed for a Gmail thread before its conversation was cached (sweep hits). */
  forThread(gmailThreadID: string): StoredInvite[] {
    if (!gmailThreadID) return [];
    const rows = this.db
      .prepare(`SELECT gmail_message_id, conversation_id, gmail_thread_id, json FROM calendar_invites WHERE gmail_thread_id = ?`)
      .all(gmailThreadID) as { gmail_message_id: string; conversation_id: string; gmail_thread_id: string; json: string }[];
    return rows.flatMap((r) => {
      const invite = readInvite(r.json);
      return invite ? [{ gmailMessageID: r.gmail_message_id, conversationID: r.conversation_id, gmailThreadID: r.gmail_thread_id, invite }] : [];
    });
  }

  /** Newest copy of an event anywhere in the mailbox: highest SEQUENCE, then latest DTSTAMP. */
  latest(uid: string, recurrenceId = ""): MessageInvite | undefined {
    const row = this.db
      .prepare(
        `SELECT json FROM calendar_invites WHERE uid = ? AND recurrence_id = ? AND method != 'reply'
         ORDER BY sequence DESC, COALESCE(dtstamp, 0) DESC, parsed_at DESC LIMIT 1`,
      )
      .get(uid, recurrenceId) as { json: string } | undefined;
    return row ? (readInvite(row.json) ?? undefined) : undefined;
  }

  /** Conversations holding a copy of this event, so a newer copy can restamp their rows. */
  conversationsFor(uid: string): string[] {
    return (this.db.prepare(`SELECT DISTINCT conversation_id FROM calendar_invites WHERE uid = ?`).all(uid) as { conversation_id: string }[])
      .map((r) => r.conversation_id)
      .filter(Boolean);
  }

  /** Events that have not ended, soonest first, for the Calendar RSVP refresh. */
  upcoming(fromMs: number, limit: number): { uid: string; recurrenceId: string; startMs: number }[] {
    return (
      this.db
        .prepare(
          `SELECT uid, recurrence_id, MIN(start_utc) AS start_utc FROM calendar_invites WHERE end_utc >= ? AND method != 'reply'
           GROUP BY uid, recurrence_id ORDER BY MIN(start_utc) LIMIT ?`,
        )
        .all(fromMs, limit) as { uid: string; recurrence_id: string; start_utc: number }[]
    ).map((r) => ({ uid: r.uid, recurrenceId: r.recurrence_id, startMs: r.start_utc }));
  }

  scanned(gmailMessageIDs: readonly string[]): Set<string> {
    const out = new Set<string>();
    for (const chunk of chunks([...new Set(gmailMessageIDs)].filter(Boolean))) {
      const rows = this.db
        .prepare(`SELECT gmail_message_id FROM invite_scan WHERE gmail_message_id IN (${chunk.map(() => "?").join(",")})`)
        .all(...chunk) as { gmail_message_id: string }[];
      for (const r of rows) out.add(r.gmail_message_id);
    }
    return out;
  }

  /** Ledger result per Gmail message id (missing ids were never scanned). */
  scanResults(gmailMessageIDs: readonly string[]): Map<string, InviteScanResult> {
    const out = new Map<string, InviteScanResult>();
    for (const chunk of chunks([...new Set(gmailMessageIDs)].filter(Boolean))) {
      const rows = this.db
        .prepare(`SELECT gmail_message_id, result FROM invite_scan WHERE gmail_message_id IN (${chunk.map(() => "?").join(",")})`)
        .all(...chunk) as { gmail_message_id: string; result: string }[];
      for (const r of rows) out.set(r.gmail_message_id, r.result === "invite" ? "invite" : r.result === "error" ? "error" : "none");
    }
    return out;
  }

  /** Messages whose scan failed for a non-retryable reason, oldest first, for the backfill's second look. */
  errored(limit: number): { gmailMessageID: string; conversationID: string }[] {
    return (
      this.db
        .prepare(`SELECT gmail_message_id, conversation_id FROM invite_scan WHERE result = 'error' ORDER BY scanned_at LIMIT ?`)
        .all(Math.max(0, Math.floor(limit))) as { gmail_message_id: string; conversation_id: string }[]
    ).map((r) => ({ gmailMessageID: r.gmail_message_id, conversationID: r.conversation_id }));
  }

  /**
   * A sweep hit parsed before its thread was cached has an empty conversation id. Once the thread
   * arrives, claim the row so restamps by UID and `dropConversation` find it.
   */
  claim(gmailMessageID: string, conversationID: string, gmailThreadID: string): void {
    if (!gmailMessageID || !conversationID) return;
    this.db
      .prepare(
        `UPDATE calendar_invites SET conversation_id = ?, gmail_thread_id = CASE WHEN ? != '' THEN ? ELSE gmail_thread_id END
         WHERE gmail_message_id = ? AND conversation_id = ''`,
      )
      .run(conversationID, gmailThreadID, gmailThreadID, gmailMessageID);
    this.db.prepare(`UPDATE invite_scan SET conversation_id = ? WHERE gmail_message_id = ? AND conversation_id = ''`).run(conversationID, gmailMessageID);
  }

  markScanned(rows: readonly { gmailMessageID: string; conversationID?: string }[], result: InviteScanResult, now: number): void {
    const stmt = this.db.prepare(
      `INSERT INTO invite_scan (gmail_message_id, conversation_id, result, scanned_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(gmail_message_id) DO UPDATE SET
         -- A scan that lost a race with an inline parse never downgrades a stored invite.
         result = CASE WHEN invite_scan.result = 'invite' AND excluded.result != 'invite' THEN 'invite' ELSE excluded.result END,
         scanned_at = excluded.scanned_at,
         conversation_id = CASE WHEN excluded.conversation_id != '' THEN excluded.conversation_id ELSE invite_scan.conversation_id END`,
    );
    for (const row of rows) stmt.run(row.gmailMessageID, row.conversationID ?? "", result, now);
  }

  putRsvp(uid: string, recurrenceId: string, response: InviteRsvp, source: RsvpSource, now: number): void {
    this.db
      .prepare(
        `INSERT INTO invite_rsvp (uid, recurrence_id, response, source, sent_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(uid, recurrence_id) DO UPDATE SET response = excluded.response, source = excluded.source, sent_at = excluded.sent_at`,
      )
      .run(uid, recurrenceId, response, source, now);
  }

  clearRsvp(uid: string, recurrenceId = ""): void {
    this.db.prepare(`DELETE FROM invite_rsvp WHERE uid = ? AND recurrence_id = ?`).run(uid, recurrenceId);
  }

  /** The user's stored answer for one event or occurrence, exactly as keyed. */
  rsvp(uid: string, recurrenceId = ""): { response: InviteRsvp; source: RsvpSource } | undefined {
    const row = this.db
      .prepare(`SELECT response, source FROM invite_rsvp WHERE uid = ? AND recurrence_id = ?`)
      .get(uid, recurrenceId) as { response: string; source: string } | undefined;
    return row && isRsvp(row.response) ? { response: row.response, source: row.source === "calendar" ? "calendar" : "z8l" } : undefined;
  }

  /** An occurrence's own answer wins; otherwise the series answer applies to it. */
  effectiveRsvp(uid: string, recurrenceId = ""): { response: InviteRsvp; source: RsvpSource } | undefined {
    return (recurrenceId ? this.rsvp(uid, recurrenceId) : undefined) ?? this.rsvp(uid, "");
  }

  /** The user's answer per UID (series answer, recurrence id ''). */
  rsvps(uids: readonly string[]): Map<string, { response: InviteRsvp; source: RsvpSource }> {
    const out = new Map<string, { response: InviteRsvp; source: RsvpSource }>();
    for (const chunk of chunks([...new Set(uids)].filter(Boolean))) {
      const rows = this.db
        .prepare(`SELECT uid, response, source FROM invite_rsvp WHERE recurrence_id = '' AND uid IN (${chunk.map(() => "?").join(",")})`)
        .all(...chunk) as { uid: string; response: string; source: string }[];
      for (const r of rows) {
        if (isRsvp(r.response)) out.set(r.uid, { response: r.response, source: r.source === "calendar" ? "calendar" : "z8l" });
      }
    }
    return out;
  }

  /** A thread left the mailbox: forget its invites and their ledger rows, so it scans again if it returns. */
  dropConversation(conversationID: string): void {
    this.db.prepare(`DELETE FROM calendar_invites WHERE conversation_id = ?`).run(conversationID);
    this.db.prepare(`DELETE FROM invite_scan WHERE conversation_id = ?`).run(conversationID);
  }

  /** Scanner bookkeeping (scan version, last sweep) in mail.sqlite's meta table. */
  meta(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }

  counts(): { invites: number; scanned: number } {
    const a = this.db.prepare(`SELECT COUNT(*) AS n FROM calendar_invites`).get() as { n: number | bigint };
    const b = this.db.prepare(`SELECT COUNT(*) AS n FROM invite_scan`).get() as { n: number | bigint };
    return { invites: Number(a.n), scanned: Number(b.n) };
  }

  clear(): void {
    this.db.exec("DELETE FROM calendar_invites; DELETE FROM invite_scan; DELETE FROM invite_rsvp;");
  }
}
