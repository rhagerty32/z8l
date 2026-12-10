import type { Attachment, Message } from "../types";

/** A calendar file: shown as the invite card, so the attachment list and counts leave it out. */
export function isCalendarAttachment(attachment: Pick<Attachment, "filename" | "mimeType">): boolean {
  const mime = (attachment.mimeType ?? "").toLowerCase();
  return mime.startsWith("text/calendar") || mime === "application/ics" || /\.(ics|vcs)$/i.test(attachment.filename ?? "");
}

/** Files to list for a message: its .ics is hidden once the message has a parsed invite. */
export function visibleAttachments(message: Pick<Message, "attachments" | "invite">): Attachment[] {
  if (!message.invite) return message.attachments;
  return message.attachments.filter((attachment) => !isCalendarAttachment(attachment));
}

/** The .ics files hidden from a message, for the "shown as the card above" note. */
export function hiddenCalendarFiles(message: Pick<Message, "attachments" | "invite">): Attachment[] {
  if (!message.invite) return [];
  return message.attachments.filter(isCalendarAttachment);
}
