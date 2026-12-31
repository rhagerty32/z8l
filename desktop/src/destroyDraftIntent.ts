/**
 * The one way a composer draft ends.
 *
 * Trash, delete, clear, discard, send, and schedule all used to hand-roll
 * some subset of pause / bump epoch / forget link / fire-and-forget delete,
 * and the subsets that forgot a step are how sent and cleared drafts came
 * back. Every ending now goes through here, in this order:
 *
 *   pause sync -> bump epoch (in-flight saves discard their result)
 *   -> capture every candidate draft id -> write tombstone
 *   -> forget the link -> clear local text -> enqueue durable deletes
 *   -> resume (unless the caller holds the pause for send/schedule)
 *
 * The delete enqueue resolves once the main process has persisted the
 * intent; Gmail deletion itself retries there with backoff, so quitting
 * right after clearing a draft cannot resurrect it.
 */

import { forgetComposeDraft } from "./composeDrafts";
import { desktopAPI } from "./desktopApi";
import { captureDraftCandidates, type DraftCandidates } from "./draftMerge";
import {
  addDraftTombstone,
  bumpGmailDraftEpoch,
  clearDraftTombstones,
  forgetGmailDraftLink,
  pauseGmailDraft,
  peekGmailDraftLink,
  resumeGmailDraft,
  type DraftTombstoneReason,
} from "./gmailDraftLinks";
import { clearReplyDraftText } from "./replyDrafts";
import type { Message } from "./types";

export type DestroyDraftOptions = {
  /** Composer key: a conversation id, "compose:open", or "compose:<local id>". */
  key: string;
  reason: DraftTombstoneReason;
  /** Extra known draft ids (stored compose row, parked link, …). */
  draftIds?: (string | undefined)[];
  /** Extra known draft message ids (adopted drafts with no draft id yet). */
  messageIDs?: (string | undefined)[];
  /** Thread messages to sweep for open draft copies. */
  messages?: Message[];
  /** Also clear the reply draft text for this key. */
  clearReplyText?: boolean;
  /** Also forget this parked compose row. */
  forgetComposeId?: string;
  /** Keep sync paused (send/schedule hold it until they settle). */
  keepPaused?: boolean;
  /** Tombstone without deleting (schedule: the draft becomes the scheduled
   *  draft; only the extra candidates are deleted by the caller/main). */
  skipDelete?: boolean;
};

export function destroyDraftIntent(options: DestroyDraftOptions): DraftCandidates {
  const { key } = options;
  pauseGmailDraft(key);
  bumpGmailDraftEpoch(key);
  const link = peekGmailDraftLink(key);
  const candidates = captureDraftCandidates({
    links: [link],
    storedDraftIds: options.draftIds,
    messages: options.messages,
  });
  for (const id of options.messageIDs ?? []) {
    if (id?.trim() && !candidates.messageIDs.includes(id.trim())) candidates.messageIDs.push(id.trim());
  }
  // Tombstone first, forget second: no crash point leaves a live Gmail
  // draft that nothing remembers to keep dead.
  addDraftTombstone({
    key,
    draftId: link?.draftId ?? candidates.draftIds[0] ?? "",
    gmailMessageID: link?.gmailMessageID ?? candidates.messageIDs[0] ?? "",
    reason: options.reason,
  });
  for (const draftId of candidates.draftIds) {
    if (draftId !== link?.draftId) {
      addDraftTombstone({ key, draftId, reason: options.reason });
    }
  }
  for (const gmailMessageID of candidates.messageIDs) {
    if (gmailMessageID !== link?.gmailMessageID) {
      addDraftTombstone({ key, gmailMessageID, reason: options.reason });
    }
  }
  forgetGmailDraftLink(key);
  if (options.clearReplyText) clearReplyDraftText(key);
  if (options.forgetComposeId) forgetComposeDraft(options.forgetComposeId);
  if (!options.skipDelete) enqueueDraftDeletes(candidates, options.reason);
  if (!options.keepPaused) resumeGmailDraft(key);
  return candidates;
}

/** Enqueue durable deletes for captured candidates. Fire-and-forget is safe
 *  here only because the main process persists the intent before resolving
 *  and retries until Gmail confirms; the tombstone already landed locally. */
export function enqueueDraftDeletes(candidates: DraftCandidates, reason: DraftTombstoneReason) {
  const api = desktopAPI();
  if (!api?.deleteGmailDraft) return;
  const coveredMessageIDs = new Set<string>();
  for (const draftId of candidates.draftIds) {
    void api.deleteGmailDraft({ draftId, reason }).catch(() => undefined);
  }
  // Message ids with no known draft id: main resolves the draft id first.
  // When we also have draft ids, still enqueue message ids — they may be a
  // second copy (adopted draft beside the linked one). Main dedupes.
  for (const gmailMessageID of candidates.messageIDs) {
    if (coveredMessageIDs.has(gmailMessageID)) continue;
    coveredMessageIDs.add(gmailMessageID);
    void api.deleteGmailDraft({ gmailMessageID, reason }).catch(() => undefined);
  }
}

/**
 * Send/schedule protocol, start: pause every composer key, bump epochs so
 * in-flight saves discard, capture all candidate draft ids, tombstone.
 * The caller passes the candidates in the send/schedule payload; main
 * deletes them through the outbox after Gmail accepts (send) or updates
 * the primary into the scheduled draft and deletes the extras (schedule).
 */
export function beginDraftSend(
  keys: string[],
  candidates: DraftCandidates,
  reason: "sent" | "scheduled",
): DraftCandidates {
  for (const key of keys) {
    pauseGmailDraft(key);
    bumpGmailDraftEpoch(key);
    const link = peekGmailDraftLink(key);
    addDraftTombstone({
      key,
      draftId: link?.draftId ?? "",
      gmailMessageID: link?.gmailMessageID ?? "",
      reason,
    });
  }
  for (const draftId of candidates.draftIds) {
    addDraftTombstone({ key: keys[0] ?? "", draftId, reason });
  }
  for (const gmailMessageID of candidates.messageIDs) {
    addDraftTombstone({ key: keys[0] ?? "", gmailMessageID, reason });
  }
  return candidates;
}

/**
 * Send/schedule protocol, settle. Success: links are forgotten (main owns
 * the deletes now) and tombstones stay. Failure/undo: id-less tombstones
 * clear and sync resumes, so the restored draft syncs and adopts again.
 */
export function finishDraftSend(keys: string[], settled: boolean) {
  for (const key of keys) {
    if (settled) forgetGmailDraftLink(key);
    else clearDraftTombstones(key);
    resumeGmailDraft(key);
  }
}
