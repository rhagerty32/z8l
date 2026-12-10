/**
 * Finding calendar invites without opening threads.
 *
 * A metadata sync (the list) has headers and a snippet but no MIME parts, so it can only flag a
 * candidate. Gmail search `filename:ics OR filename:vcs` is the authoritative sweep: the Dec 10, 2026
 * mailbox check found it also matches Outlook/Teams invites whose only calendar part is an unnamed
 * inline `text/calendar`. Any fetch that already carries the part tree (Spaces backfill, full opens)
 * confirms or rules out an invite for free.
 */
import type { GmailPayload } from "./gmailApi.js";

export const CALENDAR_MIME = new Set(["text/calendar", "application/ics", "text/x-vcalendar", "application/x-ical"]);

/** The headers a metadata sync asks for so detection costs nothing extra. */
export const INVITE_HEADERS = ["Content-Type", "Content-Class"] as const;

/** Subject prefixes calendar servers use. Requires the colon, so "Invitation to collaborate" is not one. */
export const INVITE_SUBJECT =
  /^(?:(?:re|fw|fwd)\s*:\s*)*(?:invitation|updated invitation|invitation updated|new event|updated event|event updated|canceled event|cancelled event|event canceled|event cancelled|canceled|cancelled|accepted|declined|tentatively accepted|tentative|appointment booked|appointment canceled)(?: with note)?\s*:/i;

const CALENDAR_SENDERS = new Set(["calendar-notification@google.com", "calendar-server.bounces.google.com", "noreply@calendar.icloud.com"]);

export type InviteHeaderSignals = {
  from?: string;
  subject?: string;
  contentType?: string;
  contentClass?: string;
  topMimeType?: string;
  snippet?: string;
};

/** True when headers or snippet look like a calendar message. Only a hint: the part tree decides. */
export function looksLikeInvite(signals: InviteHeaderSignals): boolean {
  const from = (signals.from ?? "").toLowerCase();
  const address = /<([^>]+)>/.exec(from)?.[1]?.trim() ?? from.trim();
  if (CALENDAR_SENDERS.has(address)) return true;
  if (/urn:content-classes:calendarmessage/i.test(signals.contentClass ?? "")) return true;
  const mime = (signals.topMimeType ?? "").toLowerCase();
  if (CALENDAR_MIME.has(mime)) return true;
  if (/^\s*text\/calendar\b/i.test(signals.contentType ?? "") || /;\s*method\s*=\s*(request|cancel|reply)\b/i.test(signals.contentType ?? "")) return true;
  if (INVITE_SUBJECT.test((signals.subject ?? "").trim())) return true;
  return /^\s*invitation from google calendar\b/i.test(signals.snippet ?? "");
}

export type CalendarPart = {
  partId?: string;
  mimeType: string;
  filename?: string;
  /** base64url text when the part body came inline. */
  data?: string;
  attachmentId?: string;
  size: number;
};

function isCalendarPart(part: GmailPayload): boolean {
  const mime = (part.mimeType ?? "").toLowerCase();
  if (CALENDAR_MIME.has(mime)) return true;
  return /\.(ics|vcs)$/i.test((part.filename ?? "").trim());
}

/**
 * Every calendar part in a message, named or not. Inline parts with data come first, so a parse
 * rarely needs an attachments.get.
 */
export function calendarParts(payload: GmailPayload | undefined): CalendarPart[] {
  const out: CalendarPart[] = [];
  const walk = (part: GmailPayload | undefined, depth: number) => {
    if (!part || depth > 8) return;
    for (const child of part.parts ?? []) walk(child, depth + 1);
    if (!isCalendarPart(part)) return;
    out.push({
      ...(part.partId ? { partId: part.partId } : {}),
      mimeType: (part.mimeType ?? "").toLowerCase(),
      ...(part.filename?.trim() ? { filename: part.filename.trim() } : {}),
      ...(part.body?.data ? { data: part.body.data } : {}),
      ...(part.body?.attachmentId ? { attachmentId: part.body.attachmentId } : {}),
      size: part.body?.size ?? 0,
    });
  };
  walk(payload, 0);
  // text/calendar before application/ics (same content in Google mail), inline data before attachment ids.
  return out.sort((a, b) => Number(Boolean(b.data)) - Number(Boolean(a.data)) || Number(b.mimeType === "text/calendar") - Number(a.mimeType === "text/calendar"));
}

/** Gmail search for the sweep. `days` bounds the first run; later runs look back a few days. */
export function inviteSweepQuery(days: number): string {
  const window = Math.max(1, Math.min(3650, Math.round(days)));
  return `(filename:ics OR filename:vcs) newer_than:${window}d`;
}

/** Calendar attachment files the invite card replaces, so the bubble does not list them twice. */
export function isCalendarFile(file: { filename?: string; mimeType?: string }): boolean {
  return CALENDAR_MIME.has((file.mimeType ?? "").toLowerCase()) || /\.(ics|vcs)$/i.test((file.filename ?? "").trim());
}
