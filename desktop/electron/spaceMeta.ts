import type { Message } from "./types.js";

/** Longest body excerpt sent to Spaces. Enough to spot an ask ("by Friday?"), never the whole message. */
export const SPACE_META_BODY_CHARS = 400;
/** Most threads one request may ask for. */
export const SPACE_META_MAX_IDS = 500;

function excerpt(message: Message): string {
  const text = (message.body || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > SPACE_META_BODY_CHARS ? text.slice(0, SPACE_META_BODY_CHARS) : text;
}

/**
 * Header-only copy of a message for Spaces: who, when, to whom, which files, plus a short excerpt.
 * No HTML, quoted text, signature, or attachment bytes leave the main process.
 */
export function metaMessage(message: Message): Message {
  return {
    id: message.id,
    conversationID: message.conversationID,
    from: message.from,
    sentAt: message.sentAt,
    body: excerpt(message),
    recipientEmails: [...(message.recipientEmails ?? [])],
    ...(message.fromName ? { fromName: message.fromName } : {}),
    ...(message.fromShared ? { fromShared: true } : {}),
    ...(message.fromSelf ? { fromSelf: true } : {}),
    ...(message.isDraft ? { isDraft: true } : {}),
    ...(message.scheduledAt ? { scheduledAt: message.scheduledAt } : {}),
    ...(message.gmailMessageID ? { gmailMessageID: message.gmailMessageID } : {}),
    // The parsed invite (title, times, UID, join link): Spaces matches it to Calendar by iCalUID.
    ...(message.invite ? { invite: { ...message.invite, ...(message.invite.guests ? { guests: { ...message.invite.guests } } : {}) } } : {}),
    ...(message.inviteHint && !message.invite ? { inviteHint: { ...message.inviteHint } } : {}),
    attachments: (message.attachments ?? []).map((a) => ({
      id: a.id,
      filename: a.filename,
      byteCount: a.byteCount,
      kind: a.kind,
      ...(a.mimeType ? { mimeType: a.mimeType } : {}),
      ...(a.gmailAttachmentID ? { gmailAttachmentID: a.gmailAttachmentID } : {}),
      ...(a.gmailMessageID ? { gmailMessageID: a.gmailMessageID } : {}),
      ...(a.partId ? { partId: a.partId } : {}),
    })),
  };
}

/** Reads each requested thread from the local mail cache and returns header-only copies. Bad ids are skipped. */
export function threadMeta(ids: unknown, read: (id: string) => Message[]): Record<string, Message[]> {
  const out: Record<string, Message[]> = {};
  if (!Array.isArray(ids)) return out;
  for (const id of ids.slice(0, SPACE_META_MAX_IDS)) {
    if (typeof id !== "string" || !id || id.length > 200 || out[id]) continue;
    try {
      const list = read(id);
      if (list.length) out[id] = list.map(metaMessage);
    } catch {
      /* a thread that fails to read just stays on its list face */
    }
  }
  return out;
}
