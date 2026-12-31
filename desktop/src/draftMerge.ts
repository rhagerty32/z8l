/**
 * Pure draft-merge decisions, shared by the sync loop and its fault-injection
 * tests. No storage, no Gmail, no store: given the last-synced base hash and
 * the local/remote content hashes, decide what may happen to a draft.
 *
 * The rule that matters: a draft is never silently overwritten. When both
 * sides changed since the base, the remote text is preserved as a conflict
 * copy and the local text wins the linked draft.
 */

export type DraftContentParts = {
  html: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  files: string[];
};

/** Plain text of editor/Gmail HTML, normalized so Gmail's rewriting of the
 *  same words hashes the same as the editor's original. */
export function draftPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function normalizedSubject(subject: string): string {
  return subject.replace(/^\s*(re|fwd?)\s*:\s*/i, "").trim().toLowerCase();
}

function normalizedEmails(emails: string[]): string[] {
  return [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))].sort();
}

/** Content hash for the merge base. FNV-1a over the normalized parts; this
 *  only has to tell "same words" from "different words", not resist attack. */
export function draftContentHash(parts: DraftContentParts): string {
  const material = JSON.stringify([
    draftPlainText(parts.html),
    normalizedEmails(parts.to),
    normalizedEmails(parts.cc),
    normalizedEmails(parts.bcc),
    normalizedSubject(parts.subject),
    [...parts.files].sort(),
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < material.length; i++) {
    hash ^= material.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16).padStart(8, "0")}:${material.length}`;
}

export type DraftMergeDecision =
  /** Remote is the only side that changed (or local is empty): take remote. */
  | "adopt"
  /** Local is the only side that changed: push local over the linked draft. */
  | "push"
  /** Both changed: preserve remote as a conflict copy, then push local. */
  | "conflict"
  /** Remote body is partial/snippet-only: never adopt or overwrite from it. */
  | "skip-partial"
  /** This draft was sent/cleared/deleted here: never bring it back. */
  | "skip-tombstone"
  /** Nothing to do. */
  | "none";

export function decideDraftMerge(input: {
  /** Hash at the last point local and remote agreed. "" = unknown (pre-v2 link). */
  baseHash: string;
  localHash: string;
  remoteHash: string;
  localEmpty: boolean;
  remotePartial: boolean;
  tombstoned: boolean;
  /** Local fingerprint still equals the last pushed fingerprint (legacy base). */
  localUnchangedSincePush?: boolean;
}): DraftMergeDecision {
  if (input.tombstoned) return "skip-tombstone";
  if (input.remotePartial) return "skip-partial";
  if (input.localHash === input.remoteHash) return "none";
  if (input.localEmpty) return "adopt";
  if (!input.baseHash) {
    // Pre-v2 link: no recorded base. If local has not moved since the last
    // push, the difference came from elsewhere (phone edit): adopt it. If
    // local moved too we cannot tell who else did, so keep the old behavior
    // once and record a base from here on.
    return input.localUnchangedSincePush ? "adopt" : "push";
  }
  const localChanged = input.localHash !== input.baseHash;
  const remoteChanged = input.remoteHash !== input.baseHash;
  if (localChanged && remoteChanged) return "conflict";
  if (remoteChanged) return "adopt";
  if (localChanged) return "push";
  return "none";
}

/**
 * A remote draft may only be adopted when its body is whole. Metadata syncs
 * carry partial/snippet bodies; adopting one would replace the real text
 * with a preview and then push the preview back over the draft.
 */
export function remoteDraftIsPartial(draft: {
  isPartial?: boolean;
  body?: string;
  htmlBody?: string;
}): boolean {
  if (draft.isPartial) return true;
  const body = (draft.htmlBody ?? draft.body ?? "").trim();
  // Gmail snippets end in an ellipsis when truncated and carry no markup.
  if (!draft.htmlBody && /(?:\.\.\.|…)$/.test(body) && body.length > 0 && !body.includes("\n")) {
    return true;
  }
  return false;
}

/** What an in-flight save may do when it finally returns. */
export function savedDraftDisposition(input: {
  epochAtStart: number;
  epochNow: number;
  paused: boolean;
  /** Local content fingerprint now vs the fingerprint that was saved. */
  fingerprintSaved: string;
  fingerprintNow: string;
  localEmptyNow: boolean;
}): "keep" | "keep-and-resave" | "discard" {
  // The draft was sent/cleared/deleted/emptied while the save was in flight.
  // The id Gmail just returned belongs to a draft nobody wants anymore:
  // delete it (durably) instead of linking it back into the composer.
  if (input.paused || input.epochNow !== input.epochAtStart || input.localEmptyNow) return "discard";
  if (input.fingerprintNow !== input.fingerprintSaved) return "keep-and-resave";
  return "keep";
}

/**
 * After Gmail says the linked draft is gone (update 404): never recreate it
 * for the same content. Only genuinely new typing after we learned it is
 * gone earns a fresh draft.
 */
export function remoteGoneDisposition(input: {
  remoteGoneFingerprint: string;
  fingerprintNow: string;
  localEmptyNow: boolean;
}): "stay-gone" | "create-fresh" | "discard" {
  if (input.localEmptyNow) return "discard";
  return input.fingerprintNow === input.remoteGoneFingerprint ? "stay-gone" : "create-fresh";
}

export type DraftCandidates = { draftIds: string[]; messageIDs: string[] };

/**
 * Every Gmail draft that could belong to a composer being sent/scheduled:
 * the linked draft, a stored compose draft id, and every open (unscheduled)
 * draft message in the thread — including adopted drafts whose link has a
 * message id but no draft id yet. Missing one leaves a copy in Drafts after
 * the send, which is how sent mail resurrects.
 */
export function captureDraftCandidates(input: {
  links?: ({ draftId?: string; gmailMessageID?: string } | undefined)[];
  storedDraftIds?: (string | undefined)[];
  messages?: { isDraft?: boolean; scheduledAt?: string; scheduleId?: string; gmailMessageID?: string }[];
}): DraftCandidates {
  const draftIds = new Set<string>();
  const messageIDs = new Set<string>();
  for (const link of input.links ?? []) {
    if (link?.draftId?.trim()) draftIds.add(link.draftId.trim());
    if (link?.gmailMessageID?.trim()) messageIDs.add(link.gmailMessageID.trim());
  }
  for (const id of input.storedDraftIds ?? []) {
    if (id?.trim()) draftIds.add(id.trim());
  }
  for (const message of input.messages ?? []) {
    if (!message.isDraft || message.scheduledAt || message.scheduleId) continue;
    if (message.gmailMessageID?.trim()) messageIDs.add(message.gmailMessageID.trim());
  }
  return { draftIds: [...draftIds], messageIDs: [...messageIDs] };
}

/** Single-writer lease for the draft sync engine across windows. */
export function draftSyncLeaseDecision(input: {
  holder: { windowId: string; at: number } | null;
  windowId: string;
  now: number;
  staleMs: number;
}): "lead" | "follow" {
  if (!input.holder) return "lead";
  if (input.holder.windowId === input.windowId) return "lead";
  return input.now - input.holder.at > input.staleMs ? "lead" : "follow";
}
