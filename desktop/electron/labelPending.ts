import type { GmailLabel, GmailLabelColor } from "./types.js";

/**
 * Local label edits Gmail has not listed yet (a labels.list that started
 * earlier still has the old name/color, and a just-created label may be
 * missing). Overlays expire: after the TTL, Gmail's catalog wins, so an
 * external rename/recolor/delete is never masked forever and a deleted
 * label is not resurrected by a stale pending create.
 */
export const PENDING_LABEL_EDIT_TTL_MS = 2 * 60 * 1000;

export type PendingLabelEdit<T> = { value: T; at: number };

export function prunePendingLabelEdits<T>(
  pending: Map<string, PendingLabelEdit<T>>,
  now: number,
  ttlMs: number = PENDING_LABEL_EDIT_TTL_MS,
): void {
  for (const [id, edit] of pending) {
    if (now - edit.at > ttlMs) pending.delete(id);
  }
}

export type PendingCreatedLabel = { label: GmailLabel; at: number };

export function prunePendingCreated(
  pending: PendingCreatedLabel[],
  now: number,
  ttlMs: number = PENDING_LABEL_EDIT_TTL_MS,
): PendingCreatedLabel[] {
  return pending.filter((entry) => now - entry.at <= ttlMs);
}

/**
 * Merge a fresh labels.list with pending local edits. Listed labels get the
 * pending rename/color overlaid (and the overlay is dropped once Gmail
 * confirms it); pending creates Gmail has not listed yet are kept until
 * they expire or are deleted locally. Pending edits also apply to pending
 * creates, so renaming/recoloring a just-created label sticks.
 */
export function overlayPendingLabels(
  listed: GmailLabel[],
  pendingCreated: PendingCreatedLabel[],
  pendingRenames: Map<string, PendingLabelEdit<string>>,
  pendingColors: Map<string, PendingLabelEdit<GmailLabelColor | null>>,
  deletedIDs: ReadonlySet<string>,
  now: number,
): { labels: GmailLabel[]; pendingCreated: PendingCreatedLabel[] } {
  prunePendingLabelEdits(pendingRenames, now);
  prunePendingLabelEdits(pendingColors, now);
  const listedIDs = new Set(listed.map((label) => label.id));
  const keptCreated = prunePendingCreated(pendingCreated, now).filter(
    (entry) => !listedIDs.has(entry.label.id) && !deletedIDs.has(entry.label.id),
  );
  const applyPending = (label: GmailLabel): GmailLabel => {
    let next = label;
    const rename = pendingRenames.get(label.id);
    if (rename) {
      if (label.name === rename.value) pendingRenames.delete(label.id);
      else next = { ...next, name: rename.value };
    }
    const color = pendingColors.get(label.id);
    if (color) {
      const confirmed =
        (label.color?.backgroundColor ?? null) === (color.value?.backgroundColor ?? null);
      if (confirmed) pendingColors.delete(label.id);
      else next = { ...next, color: color.value ?? undefined };
    }
    return next;
  };
  const labels = [
    ...listed.filter((label) => !deletedIDs.has(label.id)).map(applyPending),
    ...keptCreated.map((entry) => applyPending(entry.label)),
  ].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return { labels, pendingCreated: keptCreated };
}

/** Label ids present before a refresh but gone after it (external deletes). */
export function externallyDeletedLabelIDs(
  before: readonly GmailLabel[],
  after: readonly GmailLabel[],
): string[] {
  const afterIDs = new Set(after.map((label) => label.id));
  return before
    .filter((label) => label.id.startsWith("Label_") && !afterIDs.has(label.id))
    .map((label) => label.id);
}

export function gmailLabelsEqual(a: readonly GmailLabel[], b: readonly GmailLabel[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((label, index) => {
    const other = b[index];
    return (
      Boolean(other) &&
      label.id === other.id &&
      label.name === other.name &&
      (label.color?.backgroundColor ?? "") === (other.color?.backgroundColor ?? "") &&
      (label.color?.textColor ?? "") === (other.color?.textColor ?? "") &&
      (label.labelListVisibility ?? "labelShow") === (other.labelListVisibility ?? "labelShow") &&
      (label.messageListVisibility ?? "show") === (other.messageListVisibility ?? "show")
    );
  });
}
