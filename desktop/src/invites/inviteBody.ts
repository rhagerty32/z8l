/**
 * Where the calendar vendor's own email repeats the invite card. A note typed above that
 * template stays. The template itself does not.
 */

const TEMPLATE_START =
  /_{5,}|microsoft teams meeting|has (?:accepted|declined|tentatively accepted) this invitation|invitation from google calendar|join with google meet|you are receiving this email because you are subscribed to calendar notifications|join:\s*https:\/\/teams\.microsoft\.com|this event has been (?:updated|canceled|cancelled)/i;

/** Text to show under the invite card, or null when the body is only the calendar template. */
export function noteBesideInvite(body: string, title: string): string | null {
  const text = body.replace(/<[^>]+>/g, " ").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return null;
  const match = TEMPLATE_START.exec(text);
  if (!match) return text;
  const titled = title.trim();
  let before = text.slice(0, match.index);
  if (titled) before = before.replace(titled, "");
  before = before.replace(/\s+/g, " ").trim();
  return before.length >= 12 ? before : null;
}
