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

const PENDING_SEND_SLACK_MS = 120_000;

/**
 * A send is shown before Gmail's thread includes it. That copy has no Gmail id.
 * A short threads.get must not delete it. Once Gmail's own copy is in the list, the copy goes.
 */
function pendingSendsToKeep(existing: Message[] | undefined, incoming: Message[]): Message[] {
  if (!existing?.length) return [];
  const incomingIds = new Set(incoming.map((message) => message.id));
  const covers = incoming.filter((message) => message.gmailMessageID && !message.isDraft);
  const used = new Set<string>();
  const kept: Message[] = [];
  for (const local of existing) {
    if (local.gmailMessageID || local.isDraft || incomingIds.has(local.id)) continue;
    const from = local.from.trim().toLowerCase();
    const at = Date.parse(local.sentAt);
    const cover = covers.find((message) => {
      if (used.has(message.id) || message.from.trim().toLowerCase() !== from) return false;
      const sent = Date.parse(message.sentAt);
      return Number.isFinite(at) && Number.isFinite(sent) && sent >= at - PENDING_SEND_SLACK_MS;
    });
    if (cover) {
      used.add(cover.id);
      continue;
    }
    kept.push(local);
  }
  return kept;
}

function withPendingSends(existing: Message[] | undefined, incoming: Message[]): Message[] {
  const extra = pendingSendsToKeep(existing, incoming);
  if (extra.length === 0) return incoming;
  return [...incoming, ...extra].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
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
    return withPendingSends(
      existing,
      incoming.map((next) => keepFullBody(prevById.get(next.id), next)),
    );
  }
  const incomingPartial = incoming.every((m) => m.isPartial);
  const existingFull = existing.some((m) => !m.isPartial);
  if (incomingPartial && existingFull) return existing;
  const prevById = new Map(existing.map((message) => [message.id, message]));
  return withPendingSends(
    existing,
    incoming.map((next) => keepKnownFiles(prevById.get(next.id), next)),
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
  return /\bcid:/i.test(html);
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
