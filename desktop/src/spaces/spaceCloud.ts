import type { Space } from "./spaceTypes";
import { emptyBackfill } from "./spaceTypes.ts";
import { sanitizeSpace } from "./spaceSanitize.ts";

/**
 * Local-first Spaces sync with Supabase. Pure, so it is tested without a network.
 *
 * Synced: name, description, thumbnail choice, rules, muted, pins, note, offline toggle, timestamps and
 * tombstones. Machine-local: backfill progress (each Mac backfills its own mail cache), Calendar events,
 * topics, and every byte of mail.
 */

export const SPACE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tombstones older than this are dropped locally once the server has them too. */
export const TOMBSTONE_KEEP_MS = 30 * 86_400_000;

export type SpaceRow = {
  id: string;
  name: string;
  description: string;
  thumb: Space["thumb"];
  rules: Space["rules"];
  muted: string[];
  pins: Space["pins"];
  note: string;
  note_edited_at: string | null;
  offline_attachments: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (value: unknown): number | undefined => {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const t = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(t) ? t : undefined;
};

export function canSync(space: Pick<Space, "id">): boolean {
  return SPACE_UUID.test(space.id);
}

export function spaceToRow(space: Space): SpaceRow {
  return {
    id: space.id.toLowerCase(),
    name: space.name,
    description: space.description,
    thumb: space.thumb,
    rules: space.rules,
    muted: space.muted,
    pins: space.pins,
    note: space.note,
    note_edited_at: space.noteEditedAt ? iso(space.noteEditedAt) : null,
    offline_attachments: space.offlineAttachments,
    created_at: iso(space.createdAt),
    updated_at: iso(space.updatedAt),
    deleted_at: space.deletedAt ? iso(space.deletedAt) : null,
  };
}

/** A row from Supabase back into a Space, sanitized like anything read from disk. Backfill starts empty. */
export function rowToSpace(row: Record<string, unknown>): Space | null {
  if (typeof row.id !== "string" || !SPACE_UUID.test(row.id)) return null;
  return sanitizeSpace({
    id: row.id.toLowerCase(),
    name: row.name,
    description: row.description,
    thumb: row.thumb,
    rules: row.rules,
    muted: row.muted,
    pins: row.pins,
    note: row.note,
    noteEditedAt: ms(row.note_edited_at),
    offlineAttachments: row.offline_attachments,
    createdAt: ms(row.created_at),
    updatedAt: ms(row.updated_at),
    deletedAt: ms(row.deleted_at),
    backfill: emptyBackfill(),
  });
}

/** Fields that changed between two copies, ignoring machine-local backfill. */
function sameSynced(a: Space, b: Space): boolean {
  return JSON.stringify(spaceToRow(a)) === JSON.stringify(spaceToRow(b));
}

export type CloudMerge = {
  /** The merged list, local order first, new remote Spaces after. */
  spaces: Space[];
  /** Local copies newer than the server's (or missing there): push these. */
  push: Space[];
  /** Spaces whose rules came from the server and need a local build on this Mac. */
  rebuild: string[];
};

/**
 * Newer `updatedAt` wins per Space. A remote copy keeps this Mac's backfill progress, so a synced rule
 * change only backfills what is new. A remote tombstone hides the Space here too.
 */
export function mergeCloud(local: Space[], remoteRows: Record<string, unknown>[], now: number): CloudMerge {
  const remote = new Map<string, Space>();
  for (const row of remoteRows) {
    const space = rowToSpace(row);
    if (space) remote.set(space.id, space);
  }
  const spaces: Space[] = [];
  const push: Space[] = [];
  const rebuild: string[] = [];
  const seen = new Set<string>();
  for (const mine of local) {
    const key = mine.id.toLowerCase();
    seen.add(key);
    const theirs = remote.get(key);
    if (!canSync(mine)) {
      spaces.push(mine);
      continue;
    }
    if (!theirs) {
      // Never reached the server. An old local tombstone with no server copy can simply go.
      if (mine.deletedAt && now - mine.deletedAt > TOMBSTONE_KEEP_MS) continue;
      spaces.push(mine);
      push.push(mine);
      continue;
    }
    if (theirs.updatedAt > mine.updatedAt) {
      const adopted: Space = { ...theirs, backfill: mine.backfill, closedLoops: mine.closedLoops, ...localOnly(mine) };
      if (JSON.stringify(theirs.rules) !== JSON.stringify(mine.rules) && !theirs.deletedAt) rebuild.push(mine.id);
      spaces.push(adopted);
    } else if (mine.updatedAt > theirs.updatedAt) {
      spaces.push(mine);
      push.push(mine);
    } else {
      spaces.push(mine);
      if (!sameSynced(mine, theirs)) push.push(mine);
    }
  }
  for (const [id, theirs] of remote) {
    if (seen.has(id)) continue;
    if (theirs.deletedAt) continue;
    spaces.push(theirs);
    rebuild.push(theirs.id);
  }
  // Drop tombstones both sides agree on once they are old.
  const kept = spaces.filter((s) => !(s.deletedAt && now - s.deletedAt > TOMBSTONE_KEEP_MS && remote.get(s.id.toLowerCase())?.deletedAt));
  return { spaces: kept, push: push.filter((s) => kept.includes(s) || s.deletedAt), rebuild };
}

/** The live Spaces (no tombstones). */
export function liveSpaces(spaces: Space[]): Space[] {
  return spaces.filter((space) => !space.deletedAt);
}

/** Machine-local Collaborative Space fields a cloud row never carries. */
function localOnly(space: Space): Pick<Space, "shared" | "manualThreads" | "excludedThreads"> {
  return {
    ...(space.shared ? { shared: space.shared } : {}),
    ...(space.manualThreads ? { manualThreads: space.manualThreads } : {}),
    ...(space.excludedThreads ? { excludedThreads: space.excludedThreads } : {}),
  };
}
