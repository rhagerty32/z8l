import type { Message } from "./types.js";

/** A metadata sync is a snippet. Keep the body, quote, and signature already fetched. */
function keepFullBody(prev: Message | undefined, next: Message): Message {
  if (!prev) return next;
  // A full fetch whose .ics is a named attachment (no inline data) keeps the invite parsed earlier.
  if (!next.isPartial) return prev.invite && !next.invite ? { ...next, invite: prev.invite } : next;
  if (prev.isPartial) return keepKnownFiles(prev, next);
  return {
    ...prev,
    unread: next.unread,
    isDraft: next.isDraft,
    recipientEmails: next.recipientEmails.length ? next.recipientEmails : prev.recipientEmails,
    ...(next.invite && !prev.invite ? { invite: next.invite } : {}),
  };
}

export function mergeMessages(
  existing: Message[] | undefined,
  incoming: Message[],
  replace = false,
): Message[] {
  if (!incoming.length) return replace ? [] : (existing ?? []);
  if (!existing?.length) return incoming;
  if (replace) {
    const prevById = new Map(existing.map((message) => [message.id, message]));
    return incoming.map((next) => keepFullBody(prevById.get(next.id), next));
  }
  const incomingPartial = incoming.every((m) => m.isPartial);
  const existingFull = existing.some((m) => !m.isPartial);
  if (incomingPartial && existingFull) return existing;
  const prevById = new Map(existing.map((message) => [message.id, message]));
  return incoming.map((next) => keepKnownFiles(prevById.get(next.id), next));
}

/**
 * A Gmail message's parts never change. A later metadata sync has none, so it keeps the file list an
 * earlier attachment-search fetch found, and the files stay findable.
 */
function keepKnownFiles(prev: Message | undefined, next: Message): Message {
  let merged = next;
  if (prev?.attachments.length && !next.attachments.length && next.isPartial) {
    merged = { ...merged, attachments: prev.attachments };
  }
  // A reaction found in the full MIME stays found when a later metadata sync can only guess from the snippet.
  const known = prev?.reaction;
  if (known?.emoji && !merged.reaction?.emoji) {
    merged = { ...merged, reaction: { ...merged.reaction, ...known } };
  }
  // A parsed invite never changes for a Gmail message. A metadata sync cannot see the .ics, so it
  // keeps the invite (and the hint) an earlier full or part-tree fetch found.
  if (prev?.invite && !merged.invite) merged = { ...merged, invite: prev.invite };
  if (prev?.inviteHint && !merged.inviteHint && !merged.invite) merged = { ...merged, inviteHint: prev.inviteHint };
  return merged;
}
