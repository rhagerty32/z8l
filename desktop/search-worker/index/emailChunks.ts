import { createHash } from "node:crypto";
import { isHiddenReaction, mailboxFromLabels, mapThreads, setInlineImageSink, stableUuid } from "../../electron/gmailMap.ts";
import type { GmailThread } from "../../electron/gmailApi.ts";
import { stripLegalAndBanners } from "../../src/emailPeel.ts";
import { chunkText, cleanText } from "./chunker.ts";
import { fileTypesField, isExtractable, MAX_ATTACHMENT_BYTES } from "./fileTypes.ts";
import type { AttachmentNeed, StoredSearchThread } from "../protocol.ts";

// Inline images become a short placeholder instead of big base64 data URLs nobody indexes.
setInlineImageSink(() => "about:blank");

export type ChunkInput = { text: string; header: string };

export type EmailDoc = {
  gmailThreadId: string;
  gmailMessageId: string;
  conversationId: string;
  fromAddr: string;
  fromName: string;
  toAddrs: string;
  participants: string;
  subject: string;
  sentAt: number;
  labelIds: string;
  labelNames: string;
  mailbox: string;
  hasAttachment: boolean;
  fileTypes: string;
  filenames: string;
  automated: boolean;
  contentSha: string;
  chunks: ChunkInput[];
};

export type ThreadDocs = {
  gmailThreadId: string;
  /** Messages Gmail returned for the thread (indexed or deliberately skipped). */
  messageIds: string[];
  docs: EmailDoc[];
  attachments: AttachmentNeed[];
};

export type LabelNames = Map<string, string>;

const AUTOMATED_LABELS = ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];
const FORWARD_HEADER = /(?:-{4,}\s*Forwarded message\s*-{4,}|Begin forwarded message:)/i;

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function padded(values: string[]): string {
  const clean = values.map((value) => value.trim()).filter(Boolean);
  return clean.length ? ` ${clean.join(" ")} ` : "";
}

export function labelFields(labelIds: string[], names: LabelNames): { labelIds: string; labelNames: string; mailbox: string } {
  const set = new Set(labelIds);
  return {
    labelIds: padded(labelIds),
    labelNames: padded(labelIds.map((id) => names.get(id)?.toLowerCase() ?? "").filter(Boolean)),
    mailbox: mailboxFromLabels(set) ?? "archive",
  };
}

function isoDay(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms).toISOString().slice(0, 10);
}

function header(headers: { name: string; value: string }[] | undefined, name: string): string {
  const lower = name.toLowerCase();
  return headers?.find((h) => h.name.toLowerCase() === lower)?.value ?? "";
}

/** A message whose visible text is only a forward: index the forwarded body once (plan §5.2.5). */
function forwardedText(body: string, quoted: string | undefined): { text: string; forwardFrom: string } | null {
  if (body.replace(FORWARD_HEADER, "").trim().length > 40) return null;
  const source = FORWARD_HEADER.test(body) ? body : quoted && FORWARD_HEADER.test(quoted) ? quoted : null;
  if (!source) return null;
  const after = source.slice(source.search(FORWARD_HEADER)).replace(FORWARD_HEADER, "");
  const lines = after.split("\n");
  let i = 0;
  let forwardFrom = "";
  // Skip the From/Date/Subject/To block.
  while (i < lines.length && (lines[i]!.trim() === "" || /^(from|date|sent|subject|to|cc):/i.test(lines[i]!.trim()))) {
    const line = lines[i]!.trim();
    if (/^from:/i.test(line)) forwardFrom = line.slice(5).trim();
    i++;
  }
  return { text: lines.slice(i).join("\n"), forwardFrom };
}

/**
 * One raw Gmail thread (format=full) → index docs, reusing the app's own clipping (`mapThreads` /
 * `clipMime`) and legal-banner stripping, so quoted history and signatures are never indexed.
 */
export function threadToDocs(raw: GmailThread, accountEmail: string, labelNames: LabelNames): ThreadDocs {
  const out: ThreadDocs = { gmailThreadId: raw.id, messageIds: (raw.messages ?? []).map((m) => m.id), docs: [], attachments: [] };
  const mapped = mapThreads([raw], accountEmail, false);
  const conversation = mapped.conversations[0];
  if (!conversation) return out;
  const messages = mapped.messages[conversation.id] ?? [];
  const people = new Map(mapped.people.map((person) => [person.email.toLowerCase(), person.name]));
  const rawById = new Map((raw.messages ?? []).map((message) => [message.id, message]));
  const conversationId = stableUuid("thread", accountEmail, raw.id);
  for (const message of messages) {
    const gmailMessageId = message.gmailMessageID;
    if (!gmailMessageId) continue;
    const source = rawById.get(gmailMessageId);
    const labelIds = source?.labelIds ?? [];
    if (message.isDraft || message.scheduledAt || labelIds.includes("DRAFT")) continue;
    if (isHiddenReaction(message, messages)) continue;

    const headers = source?.payload?.headers;
    const subject = header(headers, "Subject") || conversation.subject || "";
    const fromAddr = message.from.toLowerCase();
    const fromName = message.fromName ?? people.get(fromAddr) ?? "";
    const recipients = message.recipientEmails.map((email) => email.toLowerCase());
    const sentAt = Date.parse(message.sentAt) || Number(source?.internalDate ?? 0) || 0;

    let body = stripLegalAndBanners(message.body ?? "");
    const forward = forwardedText(body, message.quotedBody);
    let forwardFrom = "";
    if (forward) {
      body = stripLegalAndBanners(forward.text);
      forwardFrom = forward.forwardFrom;
    }
    const text = cleanText(body);
    const participants = [
      fromName,
      fromAddr,
      ...recipients.map((email) => `${people.get(email) ?? ""} ${email}`.trim()),
      forwardFrom,
    ]
      .filter(Boolean)
      .join(" ");
    const files = message.attachments.filter((file) => file.filename);
    const filenames = files.map((file) => file.filename).join(" ");
    const labels = labelFields(labelIds, labelNames);
    const automated = Boolean(message.unsubscribe) || AUTOMATED_LABELS.some((label) => labelIds.includes(label));
    const embedHeader = [subject, fromName || fromAddr, isoDay(sentAt)].filter(Boolean).join(" · ");
    const chunks = chunkText(text).map((chunk) => ({ text: chunk, header: embedHeader }));
    out.docs.push({
      gmailThreadId: raw.id,
      gmailMessageId,
      conversationId,
      fromAddr,
      fromName,
      toAddrs: padded(recipients.map((email) => `${people.get(email) ?? ""} ${email}`.trim().toLowerCase())),
      participants,
      subject,
      sentAt,
      ...labels,
      hasAttachment: files.length > 0,
      fileTypes: fileTypesField(files),
      filenames,
      automated,
      contentSha: sha256(JSON.stringify([subject, participants, filenames, text])),
      chunks,
    });
    for (const file of files) {
      if (!file.gmailAttachmentID || !file.partId) continue;
      if (file.byteCount > MAX_ATTACHMENT_BYTES) continue;
      if (!isExtractable(file.filename, file.mimeType)) continue;
      out.attachments.push({
        gmailMessageId,
        attachmentId: file.gmailAttachmentID,
        partId: file.partId,
        filename: file.filename,
        mimeType: file.mimeType ?? "",
        size: file.byteCount,
      });
    }
  }
  return out;
}

/** Mail already on disk → the same index docs, without downloading the thread from Gmail again. */
export function storedThreadToDocs(thread: StoredSearchThread, labelNames: LabelNames): ThreadDocs {
  const out: ThreadDocs = {
    gmailThreadId: thread.gmailThreadId,
    messageIds: thread.messages.map((message) => message.gmailMessageId),
    docs: [],
    attachments: [],
  };
  const labelIds = thread.labelIds;
  if (labelIds.includes("DRAFT")) return out;
  for (const message of thread.messages) {
    if (!message.gmailMessageId || message.draft || message.scheduled) continue;
    if (message.reactionTo && thread.messages.some((other) => other !== message && other.rfcMessageId === message.reactionTo && !other.reactionTo)) continue;
    const fromAddr = message.from.toLowerCase();
    const fromName = message.fromName;
    const recipients = message.recipients.map((email) => email.toLowerCase());
    const sentAt = Date.parse(message.sentAt) || 0;
    let body = stripLegalAndBanners(message.body ?? "");
    const forward = forwardedText(body, message.quotedBody);
    let forwardFrom = "";
    if (forward) {
      body = stripLegalAndBanners(forward.text);
      forwardFrom = forward.forwardFrom;
    }
    const text = cleanText(body);
    const participants = [fromName, fromAddr, ...recipients, forwardFrom].filter(Boolean).join(" ");
    const files = message.attachments.filter((file) => file.filename);
    const filenames = files.map((file) => file.filename).join(" ");
    const labels = labelFields(labelIds, labelNames);
    const automated = message.automated || AUTOMATED_LABELS.some((label) => labelIds.includes(label));
    const embedHeader = [thread.subject, fromName || fromAddr, isoDay(sentAt)].filter(Boolean).join(" · ");
    const chunks = chunkText(text).map((chunk) => ({ text: chunk, header: embedHeader }));
    out.docs.push({
      gmailThreadId: thread.gmailThreadId,
      gmailMessageId: message.gmailMessageId,
      conversationId: thread.conversationId,
      fromAddr,
      fromName,
      toAddrs: padded(recipients),
      participants,
      subject: thread.subject,
      sentAt,
      ...labels,
      hasAttachment: files.length > 0,
      fileTypes: fileTypesField(files),
      filenames,
      automated,
      contentSha: sha256(JSON.stringify([thread.subject, participants, filenames, text])),
      chunks,
    });
    for (const file of files) {
      if (!file.attachmentId || !file.partId) continue;
      if (file.byteCount > MAX_ATTACHMENT_BYTES) continue;
      if (!isExtractable(file.filename, file.mimeType)) continue;
      out.attachments.push({
        gmailMessageId: message.gmailMessageId,
        attachmentId: file.attachmentId,
        partId: file.partId,
        filename: file.filename,
        mimeType: file.mimeType ?? "",
        size: file.byteCount,
      });
    }
  }
  return out;
}
