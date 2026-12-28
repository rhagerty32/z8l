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
  // The body stays; every flag/header a metadata read can see still updates.
  // Returning `prev` untouched here is what used to drop read-state changes —
  // and, at thread level, whole new replies (see mergeMessages).
  return {
    ...prev,
    unread: next.unread,
    isDraft: next.isDraft,
    recipientEmails: next.recipientEmails.length ? next.recipientEmails : prev.recipientEmails,
    ...(next.toEmails?.length ? { toEmails: next.toEmails } : {}),
    ...(next.ccEmails?.length ? { ccEmails: next.ccEmails } : {}),
    ...(next.bccEmails?.length ? { bccEmails: next.bccEmails } : {}),
    ...(next.replyTo?.length ? { replyTo: next.replyTo } : {}),
    ...(next.fromName ? { fromName: next.fromName } : {}),
    ...(next.rfcMessageID ? { rfcMessageID: next.rfcMessageID } : {}),
    ...(next.listId ? { listId: next.listId } : {}),
    ...(next.deliveredTo ? { deliveredTo: next.deliveredTo } : {}),
    ...(next.unsubscribe ? { unsubscribe: next.unsubscribe } : {}),
    // A repaired date (malformed internalDate on an earlier read) wins over epoch.
    ...(Date.parse(prev.sentAt) > 0 || !(Date.parse(next.sentAt) > 0) ? {} : { sentAt: next.sentAt }),
    ...(next.invite && !prev.invite ? { invite: next.invite } : {}),
  };
}

/** Merge one incoming message with its stored copy, whichever is fuller. */
function mergeOne(prev: Message | undefined, next: Message): Message {
  return keepKnownFiles(prev, keepFullBody(prev, next));
}

/** Last copy of each id wins; first-seen position is kept. */
function dedupeById(messages: readonly Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of messages) byId.set(message.id, message);
  return [...byId.values()];
}

function sentAtMs(message: Message): number {
  const at = Date.parse(message.sentAt);
  return Number.isFinite(at) ? at : 0;
}

/** Stable chronological order; equal/invalid dates keep their relative order. */
function bySentAt(messages: Message[]): Message[] {
  return messages
    .map((message, index) => ({ message, index }))
    .sort((a, b) => sentAtMs(a.message) - sentAtMs(b.message) || a.index - b.index)
    .map((row) => row.message);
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

function withPendingSends(
  existing: Message[] | undefined,
  incoming: Message[],
  selfEmails?: Iterable<string>,
): Message[] {
  const extra = pendingSendsToKeep(existing, incoming, selfEmails);
  if (extra.length === 0) return incoming;
  return bySentAt([...incoming, ...extra]);
}

/**
 * Merge a fetched thread into the stored one, message by message.
 *
 * `replace` is a snapshot: the incoming list is the whole thread (minus local
 * optimistic sends Gmail has not copied yet), so messages absent from it are
 * gone. Without `replace` this is an upsert: incoming messages merge with
 * their stored copies (a metadata copy never downgrades a full body, and its
 * flags still land), new messages are added, and stored messages the fetch
 * did not mention are kept. The old shortcut — all-partial incoming plus any
 * full stored message returned the stored list unchanged — silently dropped
 * every new reply a full sync or peek brought in on a thread already opened.
 */
export function mergeMessages(
  existing: Message[] | undefined,
  incoming: Message[],
  replace = false,
  selfEmails?: Iterable<string>,
): Message[] {
  const next = dedupeById(incoming);
  if (!next.length) return replace ? [] : dedupeById(existing ?? []);
  if (!existing?.length) return next;
  const prev = dedupeById(existing);
  const prevById = new Map(prev.map((message) => [message.id, message]));
  const merged = next.map((message) => mergeOne(prevById.get(message.id), message));
  if (replace) return withPendingSends(prev, merged, selfEmails);
  const incomingIds = new Set(next.map((message) => message.id));
  // A local optimistic send Gmail now covers must not survive as a duplicate;
  // every other stored message the fetch did not mention stays.
  const covered = matchPendingSendsToGmail(prev, next, selfForMerge(prev, next, selfEmails));
  const kept = prev.filter((message) => !incomingIds.has(message.id) && !covered.has(message.id));
  if (kept.length === 0) return merged;
  return bySentAt([...merged, ...kept]);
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
