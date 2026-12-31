/**
 * Which Gmail draft id belongs to a composer. Shared by the sync loop and send.
 *
 * Schema v2, account-scoped: links live under the signed-in account, so a
 * draft link from one account can never be pushed, adopted, or deleted under
 * another. Each link records the merge base hash (the content local and
 * Gmail last agreed on) beside the last-pushed fingerprint.
 *
 * Tombstones live here too: when a draft is sent, cleared, or deleted, a
 * persisted, account-scoped tombstone (30-day TTL) stops any later sync,
 * adopt, or in-flight save from resurrecting it — including after a quit.
 */

const LEGACY_STORAGE_KEY = "z8l.gmailDraftLinks.v1";
const LINKS_PREFIX = "z8l.gmailDraftLinks.v2:";
const TOMBSTONE_PREFIX = "z8l.draftTombstones.v1:";
export const DRAFT_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type GmailDraftLink = {
  draftId: string;
  gmailMessageID: string;
  /** Fingerprint of the last content pushed to (or adopted from) Gmail. */
  fingerprint: string;
  /** Content hash at the last point local and remote agreed. "" = unknown. */
  baseHash: string;
  /** Gmail told us this draft is gone (update 404). Never recreate it for
   *  the same fingerprint; new typing after this point may start fresh. */
  remoteGone?: boolean;
  updatedAt?: number;
};

export type DraftTombstoneReason = "sent" | "cleared" | "deleted" | "scheduled";

export type DraftTombstone = {
  key: string;
  draftId: string;
  gmailMessageID: string;
  reason: DraftTombstoneReason;
  at: number;
  expiresAt: number;
};

const paused = new Set<string>();
const epoch = new Map<string, number>();
let account = "";

export function draftLinkAccount(): string {
  return account;
}

/**
 * Point draft storage at an account. The first account to arrive claims the
 * legacy unscoped links (they were written by whoever was signed in before
 * scoping existed); later accounts start with their own empty map.
 */
export function setDraftLinkAccount(email: string | null | undefined) {
  const next = (email ?? "").trim().toLowerCase();
  if (next === account) return;
  account = next;
  if (!next) return;
  const store = storage();
  if (!store) return;
  try {
    if (!store.getItem(linksKey()) && store.getItem(LEGACY_STORAGE_KEY)) {
      store.setItem(linksKey(), store.getItem(LEGACY_STORAGE_KEY)!);
      store.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    /* storage unavailable; links stay session-only */
  }
  pruneTombstones();
}

function linksKey(): string {
  return `${LINKS_PREFIX}${account || "unscoped"}`;
}

function tombstoneKey(): string {
  return `${TOMBSTONE_PREFIX}${account || "unscoped"}`;
}

/** A send started. An in-flight save must not write a second draft. */
export function bumpGmailDraftEpoch(key: string) {
  const next = (epoch.get(key) ?? 0) + 1;
  epoch.set(key, next);
  return next;
}

export function gmailDraftEpoch(key: string): number {
  return epoch.get(key) ?? 0;
}

export function gmailDraftFingerprint(parts: {
  html: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  threadId: string;
  files: string[];
}): string {
  return JSON.stringify([parts.html, parts.to, parts.cc, parts.bcc, parts.subject, parts.threadId, parts.files, "br"]);
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readGmailDraftLinks(): Record<string, GmailDraftLink> {
  const raw = storage()?.getItem(linksKey()) ?? (account ? null : storage()?.getItem(LEGACY_STORAGE_KEY));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, GmailDraftLink> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const row = value as Partial<GmailDraftLink>;
      if (typeof row.draftId !== "string") continue;
      out[key] = {
        draftId: row.draftId,
        gmailMessageID: typeof row.gmailMessageID === "string" ? row.gmailMessageID : "",
        fingerprint: typeof row.fingerprint === "string" ? row.fingerprint : "",
        baseHash: typeof row.baseHash === "string" ? row.baseHash : "",
        ...(row.remoteGone ? { remoteGone: true } : {}),
        ...(typeof row.updatedAt === "number" ? { updatedAt: row.updatedAt } : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeGmailDraftLinks(links: Record<string, GmailDraftLink>) {
  try {
    storage()?.setItem(linksKey(), JSON.stringify(links));
  } catch {
    /* the in-memory copy in the sync loop still lasts this session */
  }
}

export function peekGmailDraftLink(key: string): GmailDraftLink | undefined {
  return readGmailDraftLinks()[key];
}

export function putGmailDraftLink(key: string, link: GmailDraftLink) {
  // Read-modify-write against fresh storage every time: another window may
  // have written its own links since this one last looked, and rewriting a
  // stale whole map is how pop-outs used to clobber the main window.
  const links = readGmailDraftLinks();
  links[key] = { ...link, updatedAt: Date.now() };
  writeGmailDraftLinks(links);
}

export function forgetGmailDraftLink(key: string) {
  const links = readGmailDraftLinks();
  if (!links[key]) return;
  delete links[key];
  writeGmailDraftLinks(links);
}

export function pauseGmailDraft(key: string) {
  paused.add(key);
}

export function resumeGmailDraft(key: string) {
  paused.delete(key);
}

export function gmailDraftPaused(key: string): boolean {
  return paused.has(key);
}

/* ---------------- Tombstones ---------------- */

export function readDraftTombstones(now = Date.now()): DraftTombstone[] {
  const raw = storage()?.getItem(tombstoneKey());
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const row = item as Partial<DraftTombstone>;
      if (typeof row.key !== "string" || typeof row.expiresAt !== "number" || row.expiresAt <= now) return [];
      return [
        {
          key: row.key,
          draftId: typeof row.draftId === "string" ? row.draftId : "",
          gmailMessageID: typeof row.gmailMessageID === "string" ? row.gmailMessageID : "",
          reason: (row.reason ?? "deleted") as DraftTombstoneReason,
          at: typeof row.at === "number" ? row.at : now,
          expiresAt: row.expiresAt,
        },
      ];
    });
  } catch {
    return [];
  }
}

function writeDraftTombstones(rows: DraftTombstone[]) {
  try {
    storage()?.setItem(tombstoneKey(), JSON.stringify(rows));
  } catch {
    /* session-only tombstones still guard this run via the delete outbox */
  }
}

function pruneTombstones() {
  const rows = readDraftTombstones();
  writeDraftTombstones(rows);
}

/** Record that this composer draft is finished. Written before the link is
 *  forgotten, so no crash point leaves a live draft with no memory of why
 *  it must stay dead. */
export function addDraftTombstone(input: {
  key: string;
  draftId?: string;
  gmailMessageID?: string;
  reason: DraftTombstoneReason;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  const rows = readDraftTombstones(now).filter(
    (row) =>
      !(
        row.key === input.key &&
        row.draftId === (input.draftId ?? "") &&
        row.gmailMessageID === (input.gmailMessageID ?? "")
      ),
  );
  rows.push({
    key: input.key,
    draftId: input.draftId ?? "",
    gmailMessageID: input.gmailMessageID ?? "",
    reason: input.reason,
    at: now,
    expiresAt: now + DRAFT_TOMBSTONE_TTL_MS,
  });
  writeDraftTombstones(rows);
}

/**
 * Is this draft finished? Matches on draft/message id across keys (the same
 * Gmail draft can be known as compose:open in one window and
 * compose:local-draft:x in another). An id-less tombstone only blocks the
 * same key, and only drafts that predate it — a genuinely new phone draft
 * in the same thread after a send is not the sent one.
 */
export function draftTombstoned(
  key: string,
  ids: { draftId?: string; gmailMessageID?: string; remoteAt?: number } = {},
  now = Date.now(),
): boolean {
  for (const row of readDraftTombstones(now)) {
    const idMatch =
      (ids.draftId && row.draftId && ids.draftId === row.draftId) ||
      (ids.gmailMessageID && row.gmailMessageID && ids.gmailMessageID === row.gmailMessageID);
    if (idMatch) return true;
    if (row.key !== key) continue;
    if (!row.draftId && !row.gmailMessageID) {
      if (ids.remoteAt === undefined || ids.remoteAt <= row.at + 1000) return true;
      continue;
    }
    // Same key, tombstone carries ids, caller offered none to compare.
    if (!ids.draftId && !ids.gmailMessageID) return true;
  }
  return false;
}

/** The user started typing again (or undid the send/schedule): this composer
 *  is alive, so its id-less key tombstones no longer apply. Tombstones that
 *  carry a draft/message id stay until TTL: that specific Gmail draft must
 *  never come back, while the new text syncs as a fresh draft. */
export function clearDraftTombstones(key: string, now = Date.now()) {
  const rows = readDraftTombstones(now);
  const next = rows.filter((row) => !(row.key === key && !row.draftId && !row.gmailMessageID));
  if (next.length !== rows.length) writeDraftTombstones(next);
}
