import type { SendMailAttachment } from "./desktopApi";
import { scheduledSendLabel } from "./format.ts";
import type { Attachment } from "./types";

const GMAIL_ATTACHMENT_LIMIT = 25 * 1024 * 1024;

/**
 * Exactly-once claim for a send surface: the first submit claims the key,
 * a double-click / double-submit while that send is still queueing or
 * publishing is refused. The caller releases the key when the send
 * settles (queued, published, or failed), so a deliberate retry works.
 */
export function claimSendOnce(claims: Set<string>, key: string): boolean {
  if (claims.has(key)) return false;
  claims.add(key);
  return true;
}

/**
 * What boot recovery does with one listed queued send. A result that settled
 * while the list was in flight is remembered, but only a sent one may be
 * skipped outright: a failed send that settled before recovery adopted it
 * has had no draft restore or banner yet (the result handler had no job to
 * settle), so recovery must still restore + banner + ack it — whether the
 * listed record already says "failed" or the snapshot still says
 * "sending"/"queued" and only the terminal result knows.
 */
export function queuedSendRecovery(
  recordState: "queued" | "sending" | "failed",
  terminalStatus: "sent" | "failed" | "offline" | undefined,
): "adopt" | "restore-failed" | "skip" {
  if (terminalStatus === "sent") return "skip";
  if (recordState === "failed" || terminalStatus === "failed") return "restore-failed";
  return "adopt";
}

/** Put the composer From alias on a send or schedule payload. */
export function stampPreferredFrom<T extends { fromEmail?: string }>(
  payload: T,
  fromEmail?: string,
): T {
  if (payload.fromEmail?.includes("@")) return payload;
  const wanted = fromEmail?.trim().toLowerCase();
  if (!wanted || !wanted.includes("@")) return payload;
  return { ...payload, fromEmail: wanted };
}

export function reviewedRecipientLanes(message: {
  toEmails?: string[];
  ccEmails?: string[];
  recipientEmails: string[];
  bccEmails?: string[];
}): { to: string[]; cc: string[]; bcc: string[] } {
  const bcc = [...(message.bccEmails ?? [])];
  if (message.toEmails?.length || message.ccEmails?.length) {
    return {
      to: [...(message.toEmails ?? [])],
      cc: [...(message.ccEmails ?? [])],
      bcc,
    };
  }
  const bccSet = new Set(bcc.map((email) => email.toLowerCase()));
  return {
    to: message.recipientEmails.filter((email) => !bccSet.has(email.toLowerCase())),
    cc: [],
    bcc,
  };
}

/** Send needs a To address. A Bcc-only draft is not enough. A typed To counts. */
export function composerHasToRecipient(
  addressing: { to: string[]; cc: string[]; bcc: string[] } | undefined,
  pendingTo = "",
): boolean {
  if (!addressing) return true;
  if (pendingTo.trim()) return true;
  return addressing.to.some((email) => email.trim().length > 0);
}

export function attachmentsExceedGmailLimit(
  files: readonly { byteCount?: number }[] | undefined,
): boolean {
  return (files ?? []).some((file) => (file.byteCount ?? 0) > GMAIL_ATTACHMENT_LIMIT);
}

export function composerSendBlockReason(input: {
  hasTo: boolean;
  hasBody: boolean;
  oversized: boolean;
}): string | null {
  if (input.oversized) return "Remove the file that is too large for Gmail";
  if (!input.hasTo) return "Add a To address";
  if (!input.hasBody) return "Write a message";
  return null;
}

/** Same time slot as the bubble clock. No extra row. */
export function scheduledBubbleLabel(input: {
  scheduledAt?: string;
  failure?: string;
  scheduling?: boolean;
}): string | null {
  if (input.scheduling) return "Scheduling…";
  if (input.failure) return "Did not send";
  if (input.scheduledAt) return scheduledSendLabel(input.scheduledAt);
  return null;
}

export function attachmentsFromSendPayload(files: readonly SendMailAttachment[]): Attachment[] {
  return files.map((file, index) => {
    const mime = file.mimeType ?? "";
    const image = mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|heic)$/i.test(file.filename);
    return {
      id: `restore-${index}-${file.filename}`,
      filename: file.filename,
      byteCount: 0,
      kind: image ? "image" : "file",
      mimeType: file.mimeType,
      dataURL: file.dataURL,
      fileURL: file.fileURL,
      gmailMessageID: file.gmailMessageID,
      gmailAttachmentID: file.gmailAttachmentID,
    };
  });
}

export function threadingHeadersFromMessages(
  messages: readonly { rfcMessageID?: string; isDraft?: boolean; scheduledAt?: string }[],
): { inReplyTo?: string; references?: string } {
  const ids = messages
    .filter((message) => !message.isDraft && !message.scheduledAt)
    .map((message) => message.rfcMessageID?.trim())
    .filter((id): id is string => Boolean(id));
  const last = ids.at(-1);
  if (!last) return {};
  const angled = (id: string) => (id.startsWith("<") && id.endsWith(">") ? id : `<${id}>`);
  return {
    inReplyTo: last,
    references: ids.slice(-12).map(angled).join(" "),
  };
}

export function sameAttachmentSnapshot(
  current: readonly { filename: string; dataURL?: string; fileURL?: string }[] | undefined,
  sent: readonly { filename: string; dataURL?: string; fileURL?: string }[],
): boolean {
  const now = current ?? [];
  if (now.length !== sent.length) return false;
  return now.every((file, index) => {
    const other = sent[index];
    return Boolean(other) && file.filename === other.filename && file.dataURL === other.dataURL && file.fileURL === other.fileURL;
  });
}
