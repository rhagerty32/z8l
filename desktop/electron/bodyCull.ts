/** Full message bodies older than this are replaced with a snippet. Opening the thread fetches them again. */
export const BODY_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** How often a long-running session looks for bodies that have aged past `BODY_KEEP_MS`. */
export const BODY_CULL_EVERY_MS = 24 * 60 * 60 * 1000;

/** Plain-text preview kept on a culled message. About a Gmail snippet. */
export const BODY_SNIPPET_CHARS = 180;

type CullAttachment = { dataURL?: string; fileURL?: string };

export type CullableMessage = {
  sentAt: string;
  body: string;
  isPartial?: boolean;
  isDraft?: boolean;
  unread?: boolean;
  scheduledAt?: string;
  scheduleId?: string;
  htmlBody?: string;
  rawHtmlBody?: string;
  quotedBody?: string;
  signatureBody?: string;
  attachments?: CullAttachment[];
};

function snippet(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  if (flat.length <= BODY_SNIPPET_CHARS) return flat;
  return `${flat.slice(0, BODY_SNIPPET_CHARS).trimEnd()}…`;
}

function lightAttachments<A extends CullAttachment>(attachments: A[] | undefined): A[] | undefined {
  if (!attachments?.some((attachment) => attachment.dataURL || attachment.fileURL)) return attachments;
  return attachments.map((attachment) => {
    if (!attachment.dataURL && !attachment.fileURL) return attachment;
    const { dataURL: _data, fileURL: _file, ...rest } = attachment;
    return rest as A;
  });
}

function cullMessage<M extends CullableMessage>(message: M, now: number): M {
  if (message.isDraft || message.scheduledAt || message.scheduleId) return message;
  const sent = Date.parse(message.sentAt);
  if (!Number.isFinite(sent) || now - sent < BODY_KEEP_MS) return message;
  const attachments = lightAttachments(message.attachments);
  const heavy =
    Boolean(message.htmlBody || message.rawHtmlBody || message.quotedBody || message.signatureBody) ||
    (!message.isPartial && message.body.length > BODY_SNIPPET_CHARS) ||
    attachments !== message.attachments;
  if (!heavy) return message;
  const body = snippet(message.body);
  return {
    ...message,
    body,
    isPartial: true,
    htmlBody: undefined,
    rawHtmlBody: undefined,
    quotedBody: undefined,
    signatureBody: undefined,
    ...(attachments ? { attachments } : {}),
  };
}

/** Newest inbox threads whose bodies stay local across restarts, even past `BODY_KEEP_MS`. */
export const NEWEST_INBOX_BODY_KEEP = 24;

export function newestInboxThreadIDs(
  conversations: readonly { id: string; mailbox?: string; lastMessageAt?: string }[],
  limit = NEWEST_INBOX_BODY_KEEP,
): string[] {
  if (limit <= 0) return [];
  return conversations
    .filter((conversation) => conversation.mailbox === "inbox")
    .sort((a, b) => (Date.parse(b.lastMessageAt ?? "") || 0) - (Date.parse(a.lastMessageAt ?? "") || 0))
    .slice(0, limit)
    .map((conversation) => conversation.id);
}

/**
 * Drop stored HTML and long text once a message is a week old. The thread, headers,
 * snippet, and attachment names stay, so the list does not change. `keep` is threads
 * opened this session plus the newest inbox threads; those bodies stay until the next launch.
 * Returns the same record when nothing changed.
 */
export function cullStaleBodies<M extends CullableMessage>(
  messages: Record<string, M[]>,
  now: number,
  keep: ReadonlySet<string> = new Set(),
): Record<string, M[]> {
  let changed = false;
  const out: Record<string, M[]> = {};
  for (const [id, list] of Object.entries(messages)) {
    if (keep.has(id)) {
      out[id] = list;
      continue;
    }
    let listChanged = false;
    const next = list.map((message) => {
      const culled = cullMessage(message, now);
      if (culled !== message) listChanged = true;
      return culled;
    });
    out[id] = listChanged ? next : list;
    if (listChanged) changed = true;
  }
  return changed ? out : messages;
}

/** Bytes a prune would reclaim from one message: everything past the snippet. */
export function heavyBodyBytes(message: CullableMessage): number {
  let bytes = 0;
  for (const part of [message.htmlBody, message.rawHtmlBody, message.quotedBody, message.signatureBody]) {
    if (part) bytes += Buffer.byteLength(part);
  }
  if (!message.isPartial && message.body.length > BODY_SNIPPET_CHARS) {
    bytes += Buffer.byteLength(message.body) - BODY_SNIPPET_CHARS;
  }
  for (const attachment of message.attachments ?? []) {
    if (attachment.dataURL) bytes += Buffer.byteLength(attachment.dataURL);
    if (attachment.fileURL) bytes += Buffer.byteLength(attachment.fileURL);
  }
  return bytes;
}

/**
 * Threshold prune for one thread (issue #138): same snippet shape as the
 * week-old cull, but age does not matter — the storage threshold chose
 * this thread. Drafts, scheduled sends, and unread messages stay whole.
 * The thread row and snippets remain; opening the thread re-fetches.
 */
export function pruneThreadBodies<M extends CullableMessage>(
  messages: readonly M[],
): { messages: M[]; freedBytes: number; changed: boolean } {
  let freedBytes = 0;
  let changed = false;
  const next = messages.map((message) => {
    if (message.isDraft || message.scheduledAt || message.scheduleId || message.unread) return message;
    const heavy = heavyBodyBytes(message);
    if (heavy === 0) return message;
    const attachments = lightAttachments(message.attachments);
    changed = true;
    freedBytes += heavy;
    return {
      ...message,
      body: snippet(message.body),
      isPartial: true,
      htmlBody: undefined,
      rawHtmlBody: undefined,
      quotedBody: undefined,
      signatureBody: undefined,
      ...(attachments ? { attachments } : {}),
    };
  });
  return { messages: changed ? next : [...messages], freedBytes, changed };
}
