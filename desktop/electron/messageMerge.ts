import { matchPendingSendsToGmail, pendingSendsUncovered, selfEmailSet } from "./pendingSendMatch.js";
import type { Message } from "./types.js";

/** A metadata sync is a snippet. Keep the body, quote, and signature already fetched. */
function keepFullBody(prev: Message | undefined, next: Message): Message {
  if (!prev) return next;
  // A full fetch whose .ics is a named attachment (no inline data) keeps the invite parsed earlier.
  if (!next.isPartial) {
    const full = prev.invite && !next.invite ? { ...next, invite: prev.invite } : next;
    return keepResolvedInlineHtml(prev, full);
  }
  if (prev.isPartial) return keepKnownFiles(prev, next);
  return {
    ...prev,
    unread: next.unread,
    isDraft: next.isDraft,
    recipientEmails: next.recipientEmails.length ? next.recipientEmails : prev.recipientEmails,
    ...(next.invite && !prev.invite ? { invite: next.invite } : {}),
  };
}

/**
 * A send is shown before Gmail's thread includes it. That copy has no Gmail id.
 * A short threads.get must not delete it. Once Gmail's own copy is in the list, the copy goes.
 */
function selfForMerge(
  existing: Message[] | undefined,
  incoming: Message[],
  selfEmails?: Iterable<string>,
): Set<string> {
  return selfEmailSet(null, [
    ...(selfEmails ?? []),
    ...(existing ?? []).filter((message) => !message.gmailMessageID).map((message) => message.from),
    ...incoming.filter((message) => message.fromSelf).map((message) => message.from),
  ]);
}

function pendingSendsToKeep(
  existing: Message[] | undefined,
  incoming: Message[],
  selfEmails?: Iterable<string>,
): Message[] {
  return pendingSendsUncovered(existing, incoming, selfForMerge(existing, incoming, selfEmails));
}

/** A later partial read must not keep a local send that the full thread already replaced. */
function dropCoveredPending(existing: Message[], selfEmails?: Iterable<string>): Message[] {
  const matched = matchPendingSendsToGmail(
    existing,
    existing,
    selfForMerge(existing, existing, selfEmails),
  );
  if (matched.size === 0) return existing;
  return existing.filter((message) => !matched.has(message.id));
}

function withPendingSends(
  existing: Message[] | undefined,
  incoming: Message[],
  selfEmails?: Iterable<string>,
): Message[] {
  const extra = pendingSendsToKeep(existing, incoming, selfEmails);
  if (extra.length === 0) return incoming;
  return [...incoming, ...extra].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
}

export function mergeMessages(
  existing: Message[] | undefined,
  incoming: Message[],
  replace = false,
  selfEmails?: Iterable<string>,
): Message[] {
  if (!incoming.length) return replace ? [] : (existing ?? []);
  if (!existing?.length) return incoming;
  if (replace) {
    const prevById = new Map(existing.map((message) => [message.id, message]));
    return withPendingSends(
      existing,
      incoming.map((next) => keepFullBody(prevById.get(next.id), next)),
      selfEmails,
    );
  }
  const incomingPartial = incoming.every((m) => m.isPartial);
  const existingFull = existing.some((m) => !m.isPartial);
  if (incomingPartial && existingFull) return dropCoveredPending(existing, selfEmails);
  const prevById = new Map(existing.map((message) => [message.id, message]));
  return withPendingSends(
    existing,
    incoming.map((next) => keepKnownFiles(prevById.get(next.id), next)),
    selfEmails,
  );
}

/**
 * A Gmail message's parts never change. A later metadata sync has none, so it keeps the file list an
 * earlier attachment-search fetch found, and the files stay findable.
 */
function hasResolvedImage(html: string): boolean {
  return /(?:z8l-blob:\/\/|data:image\/)/i.test(html);
}

function hasUnresolvedCid(html: string): boolean {
  // A picture that is still a cid: source. "cid:" in alt text is a saved image.
  return /\bsrc\s*=\s*["']?\s*cid:/i.test(html);
}

/**
 * A text-first fetch still carries `cid:` until the image bytes arrive. That pass must not replace
 * HTML that already shows those pictures, or the bubble paints them and then swaps in the broken tile.
 * A later pass whose images resolved has no `cid:` left, so it still wins.
 */
function preferResolvedHtml(prev: string | undefined, next: string | undefined): string | undefined {
  if (!prev || !next) return next;
  if (!hasUnresolvedCid(next) || !hasResolvedImage(prev)) return next;
  return prev;
}

function keepResolvedInlineHtml(prev: Message, next: Message): Message {
  if (next.isDraft) return next;
  const htmlBody = preferResolvedHtml(prev.htmlBody, next.htmlBody);
  const rawHtmlBody = preferResolvedHtml(prev.rawHtmlBody, next.rawHtmlBody);
  if (htmlBody === next.htmlBody && rawHtmlBody === next.rawHtmlBody) return next;
  return { ...next, htmlBody, rawHtmlBody };
}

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
