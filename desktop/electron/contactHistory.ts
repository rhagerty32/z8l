import type { Attachment, Conversation, Message } from "./types.js";

/**
 * Everything the contact page shows about one person, derived from the local
 * mail cache. No Gmail calls: the caller feeds cached conversations/messages
 * in, this module folds them into history rows, shared files, and stats.
 */

export type ContactThreadRow = {
  conversationID: string;
  subject: string;
  /** Snippet of the newest message from the contact, else the newest message. */
  preview: string;
  /** Newest message time in the thread, ISO. */
  lastAt: string;
  messageCount: number;
  unread: boolean;
};

export type ContactFileRow = {
  attachment: Attachment;
  /** The message the file arrived on, bodies stripped. Enough for preview/download. */
  message: Message;
  /** How many copies of the same file name + size were shared. */
  copies: number;
  /** Newest copy's message time, ISO. */
  lastAt: string;
};

export type ContactStats = {
  threadCount: number;
  fileCount: number;
  /** Oldest message involving the contact, ISO. Null when there is no mail. */
  firstContactAt: string | null;
  /** Newest message involving the contact, ISO. Null when there is no mail. */
  lastAt: string | null;
  /** Median hours the contact takes to reply to the user. Null without enough pairs. */
  typicalReplyHours: number | null;
};

export type ContactHistory = {
  email: string;
  threads: ContactThreadRow[];
  files: ContactFileRow[];
  stats: ContactStats;
};

const MAX_THREADS = 200;
const MAX_FILES = 100;
const PREVIEW_CHARS = 140;

function norm(email: string): string {
  return email.trim().toLowerCase();
}

function involves(message: Message, email: string): boolean {
  if (norm(message.from) === email) return true;
  const recipients = [...(message.recipientEmails ?? []), ...(message.toEmails ?? []), ...(message.ccEmails ?? [])];
  return recipients.some((entry) => norm(entry) === email);
}

function isRealMessage(message: Message): boolean {
  return !message.isDraft && !message.reaction?.emoji;
}

function previewOf(message: Message): string {
  const text = (message.body || "").replace(/\s+/g, " ").trim();
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : text;
}

function stripBodies(message: Message): Message {
  const { body: _body, htmlBody: _html, rawHtmlBody: _raw, quotedBody: _quoted, signatureBody: _sig, ...rest } =
    message;
  return { ...rest, body: "" };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Median reply latency: for each message from the contact, the gap since the
 * user's previous message in the same thread, when that gap is under a week
 * (longer gaps are a new conversation, not a slow reply). Needs 3+ pairs.
 */
function typicalReplyHours(threads: Message[][], email: string, self: Set<string>): number | null {
  const gaps: number[] = [];
  for (const messages of threads) {
    let lastSelfAt: number | null = null;
    for (const message of messages) {
      const at = Date.parse(message.sentAt);
      if (!Number.isFinite(at)) continue;
      const from = norm(message.from);
      if (self.has(from) || message.fromSelf) {
        lastSelfAt = at;
      } else if (from === email && lastSelfAt !== null) {
        const hours = (at - lastSelfAt) / 3_600_000;
        if (hours > 0 && hours <= 24 * 7) gaps.push(hours);
        lastSelfAt = null;
      }
    }
  }
  return gaps.length >= 3 ? median(gaps) : null;
}

export function buildContactHistory(input: {
  email: string;
  selfEmails: string[];
  conversations: Conversation[];
  messagesByConversation: Record<string, Message[]>;
}): ContactHistory {
  const email = norm(input.email);
  const self = new Set(input.selfEmails.map(norm).filter(Boolean));
  const threads: ContactThreadRow[] = [];
  const fileCopies = new Map<string, ContactFileRow>();
  const involvedThreads: Message[][] = [];
  let firstContactAt: string | null = null;
  let lastAt: string | null = null;

  for (const conversation of input.conversations) {
    if (conversation.mailbox === "spam" || conversation.mailbox === "trash") continue;
    const messages = (input.messagesByConversation[conversation.id] ?? [])
      .filter(isRealMessage)
      .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    const involved = messages.filter((message) => involves(message, email));
    const participant = conversation.participantEmails.some((entry) => norm(entry) === email);
    if (!involved.length && !participant) continue;
    // A participant with no cached messages still counts as a thread row.
    const basis = involved.length ? involved : messages;
    if (!basis.length && !participant) continue;
    involvedThreads.push(messages);

    for (const message of involved) {
      if (!firstContactAt || message.sentAt < firstContactAt) firstContactAt = message.sentAt;
      if (!lastAt || message.sentAt > lastAt) lastAt = message.sentAt;
      for (const attachment of message.attachments ?? []) {
        const key = `${attachment.filename.toLowerCase()}|${attachment.byteCount}`;
        const existing = fileCopies.get(key);
        if (existing) {
          existing.copies += 1;
          if (message.sentAt > existing.lastAt) {
            existing.attachment = attachment;
            existing.message = stripBodies(message);
            existing.lastAt = message.sentAt;
          }
        } else {
          fileCopies.set(key, {
            attachment,
            message: stripBodies(message),
            copies: 1,
            lastAt: message.sentAt,
          });
        }
      }
    }

    const newest = basis[basis.length - 1];
    const newestFromContact = [...involved].reverse().find((message) => norm(message.from) === email);
    threads.push({
      conversationID: conversation.id,
      subject: conversation.localTitle || conversation.subject || "(no subject)",
      preview: newestFromContact ? previewOf(newestFromContact) : (conversation.preview ?? ""),
      lastAt: newest?.sentAt ?? conversation.lastMessageAt,
      messageCount: conversation.messageCount ?? messages.length,
      unread: conversation.unread,
    });
  }

  threads.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const files = [...fileCopies.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));

  return {
    email,
    threads: threads.slice(0, MAX_THREADS),
    files: files.slice(0, MAX_FILES),
    stats: {
      threadCount: threads.length,
      fileCount: files.length,
      firstContactAt,
      lastAt,
      typicalReplyHours: typicalReplyHours(involvedThreads, email, self),
    },
  };
}
