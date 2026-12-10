/**
 * Where the calendar vendor's own email repeats the invite card. A note typed above that
 * template stays (line breaks and all). The template itself does not. Pure and dependency-free so
 * the reader and its tests share it.
 *
 * Covers Google Calendar (invites, updates, cancellations, RSVP replies), Microsoft Teams / Outlook,
 * Zoom, Webex, iCloud, Calendly and Luma, in plain-text or HTML-ish bodies, forwarded or not. When no
 * template is recognized the body comes back untouched, so a normal email is never rewritten.
 */

/** Same-line lead-in before a phrase, so "Dean Smith has accepted…" goes with the template. */
const LEAD = String.raw`(?:^[^\n]{0,100}?)`;

const MARKERS: RegExp[] = [
  // Google Calendar
  new RegExp(String.raw`${LEAD}\bhas (?:accepted|declined|tentatively accepted) this invitation`, "im"),
  /^[^\n]*\binvitation from google calendar\b/im,
  /\bjoin with google meet\b/i,
  /\bmeet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/i,
  /^\s*join by phone\b/im,
  /\byou are receiving this (?:courtesy )?email because\b/i,
  /\bview all guest info\b/i,
  /\bforwarding this invitation could allow\b/i,
  /\breply for [^\n]{1,120} and view more details\b/i,
  /\bthis event has been (?:updated|changed|canceled|cancelled)\b/i,
  /^\s*you have been invited (?:by [^\n]{1,120} )?to (?:the following|this) event\b/im,
  // Microsoft Teams / Outlook
  /_{10,}/,
  /\bmicrosoft teams (?:meeting|need help\?)/i,
  /\bjoin (?:the meeting|on your computer, mobile app or room device|microsoft teams meeting)\b/i,
  /\bclick here to join the meeting\b/i,
  /\bjoin:\s*https:\/\/teams\.(?:microsoft|live)\.com/i,
  /^\s*meeting id:\s*[\d ]{6,}/im,
  /^\s*-{3,}\s*original appointment\s*-{3,}/im,
  // Zoom
  new RegExp(String.raw`${LEAD}\bis inviting you to a scheduled zoom meeting\b`, "im"),
  /^\s*join zoom meeting\b/im,
  /^\s*one tap mobile\b/im,
  // Webex
  /^\s*join (?:the )?webex meeting\b/im,
  /^\s*(?:webex )?meeting number(?: \(access code\))?:/im,
  /^\s*join by meeting number\b/im,
  // iCloud / Apple Calendar
  new RegExp(String.raw`${LEAD}\bhas invited you to (?:an? |the )?(?:event|"|“)`, "im"),
  /^\s*invitation from icloud\b/im,
  // Calendly
  /\ba new event has been scheduled\b/i,
  /^\s*event type:/im,
  /\bview event in calendly\b/i,
  // Luma
  /\byou(?:'|’)re registered (?:for|to)\b/i,
  /^\s*view event page\b/im,
];

const WEEKDAY = /\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?\b/gi;
const MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?/gi;
const TIME_WORDS = /(?<![a-z])(?:am|pm|a\.m\.|p\.m\.|gmt|utc|[ecmpah][sd]t|pt|et|ct|mt|bst|cet|cest|ist|aest|to|at|from|until|all day|every|weekly|daily|on|and)(?![a-z])/gi;

/** A line that is only a date and time ("Wednesday Dec 9, 2026 ⋅ 3pm – 3:30pm"), not prose that mentions one. */
export function isDateLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 140 || !/\d/.test(t)) return false;
  const residue = t.replace(WEEKDAY, "").replace(MONTH, "").replace(TIME_WORDS, "").replace(/[^a-z]+/gi, "");
  return residue.length <= 2;
}

/** "Mountain Time - Denver", "(GMT-07:00) Mountain Time (US & Canada)", "Pacific Standard Time". */
function isZoneLine(line: string): boolean {
  const t = line.trim();
  return /^\(?(?:gmt|utc)\s*[+\-−]\s*\d/i.test(t) || /^[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)* Time(?: - [A-Z][\w ./]+)?$/.test(t);
}

const LEADING_HEADER = /^(?:(?:updated |new )?invitation|accepted|declined|tentatively accepted|tentative|canceled event|cancelled event|updated event|event canceled|event cancelled)(?: with note)?:/i;
const TRAILING_HEADER =
  /^(?:from|sent|date|to|cc|bcc|subject|when|where|organizer|attendees|required|optional)\s*:|^-{3,}\s*(?:forwarded message|original (?:message|appointment))\s*-{3,}$|^begin forwarded message:?$|^on .{3,200} wrote:$|^>/i;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
  zwnj: "",
  zwj: "",
};

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const n = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(n);
      } catch {
        return whole;
      }
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Plain text with line structure: tags out (block tags become breaks), entities decoded, spaces tidied. */
export function plainInviteText(body: string): string {
  let text = body.replace(/\r\n?/g, "\n");
  if (/<\/?[a-z][^>]*>/i.test(text)) {
    text = text
      .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|tr|li|h[1-6]|table|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
  }
  return decodeEntities(text)
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Earliest template marker in `text`, or -1. */
export function templateStart(text: string): number {
  let best = -1;
  for (const marker of MARKERS) {
    const m = marker.exec(text);
    if (m && (best < 0 || m.index < best)) best = m.index;
  }
  return best;
}

/** True when the body carries a recognizable calendar-vendor template. */
export function looksLikeInviteTemplate(body: string): boolean {
  return templateStart(plainInviteText(body)) >= 0;
}

/** A Google RSVP reply with a note: "Dean has accepted this invitation and says: …". */
function rsvpNote(text: string): string | null {
  const m = /has (?:accepted|declined|tentatively accepted) this invitation (?:and says|with (?:a |the )?note)\s*:?\s*([\s\S]+?)(?:\n\s*\n|\bjoin with google meet\b|\binvitation from google calendar\b|$)/i.exec(text);
  const note = m?.[1]?.replace(/^["“”']+|["“”']+$/g, "").trim();
  return note ? note : null;
}

/** A vendor's own salutation ("Hi Ryan,") is not a note anyone wrote. */
const GREETING_ONLY = /^(?:hi|hello|hey|dear|greetings)\b[^\n]{0,40}[,!.:]?$/i;

function meaningful(note: string): boolean {
  return /[\p{L}]{2,}/u.test(note) && !isDateLine(note) && !GREETING_ONLY.test(note.trim());
}

/** Text to show under the invite card, or null when the body is only the calendar template. */
export function noteBesideInvite(body: string, title: string): string | null {
  const text = plainInviteText(body ?? "");
  if (!text) return null;
  const replyNote = rsvpNote(text);
  const start = templateStart(text);
  if (start < 0) return replyNote ?? body.trim();
  const titled = title.trim().toLowerCase();
  const lines = text.slice(0, start).split("\n").map((line) => line.trim());
  // Vendor header above the template: the title, its date and zone lines, "Invitation: …".
  while (lines.length) {
    const line = lines[0];
    const lower = line.toLowerCase();
    if (!line || (titled && (lower === titled || lower.replace(/[\s.]+$/, "") === titled)) || isDateLine(line) || isZoneLine(line) || LEADING_HEADER.test(line)) {
      lines.shift();
      continue;
    }
    if (titled && lower.startsWith(titled) && isDateLine(line.slice(titled.length))) {
      lines.shift();
      continue;
    }
    break;
  }
  // Forward / quote headers between the note and the template.
  let poppedDate = false;
  while (lines.length) {
    const line = lines[lines.length - 1];
    if (!line || TRAILING_HEADER.test(line) || isDateLine(line) || isZoneLine(line) || (titled && line.toLowerCase() === titled)) {
      if (isDateLine(line) || isZoneLine(line)) poppedDate = true;
      lines.pop();
      continue;
    }
    // Title unknown (scan still running): the vendor title line sits right above its date line.
    if (poppedDate && !titled && line.length <= 100 && !/[.!?:,;)]$/.test(line)) {
      lines.pop();
      poppedDate = false;
      continue;
    }
    break;
  }
  const note = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (replyNote && (!note || !meaningful(note))) return replyNote;
  return note && meaningful(note) ? note : replyNote;
}

/** What the reader draws for one message around its invite. */
export type InviteBodyPlan = {
  /** The parsed card, the pending stand-in, or neither. */
  card: "invite" | "pending" | "none";
  /** Body text to show under the card, or null to show no body (the card says it all). Undefined: the normal body. */
  note: string | null | undefined;
  /** Draw the plain text, never the vendor's HTML. */
  plainOnly: boolean;
  /** Leave .ics files out of the attachment list. */
  hideCalendarFiles: boolean;
};

/**
 * The reader's decision for a message: a parsed invite shows its card and only a note written above
 * the vendor template; a message whose invite is still being read (`holding`) shows the pending card
 * and, at most, a note a known template already separates, never the raw template; anything else is
 * a normal email. A partial (snippet) body under an invite is the template's first line, so it waits
 * for the full body instead of flashing.
 */
export function inviteBodyPlan(args: { inviteTitle?: string; holding: boolean; isPartial?: boolean; body: string }): InviteBodyPlan {
  if (args.inviteTitle !== undefined) {
    const note = args.isPartial ? null : noteBesideInvite(args.body, args.inviteTitle);
    return { card: "invite", note, plainOnly: true, hideCalendarFiles: true };
  }
  if (args.holding) {
    const note = !args.isPartial && looksLikeInviteTemplate(args.body) ? noteBesideInvite(args.body, "") : null;
    return { card: "pending", note, plainOnly: true, hideCalendarFiles: true };
  }
  return { card: "none", note: undefined, plainOnly: false, hideCalendarFiles: false };
}
