import type { Person } from "./types.js";

export type SentStamp = {
  from: string;
  sentAt: string;
  fromSelf?: boolean;
  recipientEmails?: string[];
};

/** Keep the later ISO time. An empty side does not erase a known time. */
export function laterStamp(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/** Record a send on the contact. A later send replaces an earlier one. */
export function noteEmailed(person: Person, sentAt: string): void {
  if (!sentAt) return;
  if (!person.lastEmailedAt || sentAt > person.lastEmailedAt) person.lastEmailedAt = sentAt;
}

/**
 * Stamp each known person with the newest time you sent them mail.
 * Incoming mail, drafts, and your own addresses do not count.
 */
export function applySentStamps(
  people: Record<string, Person>,
  messages: readonly SentStamp[],
  selfEmails: ReadonlySet<string>,
): { people: Record<string, Person>; changed: boolean } {
  const latest = new Map<string, string>();
  for (const message of messages) {
    if (!message.sentAt) continue;
    const from = message.from.trim().toLowerCase();
    if (!message.fromSelf && !selfEmails.has(from)) continue;
    for (const raw of message.recipientEmails ?? []) {
      const email = raw.trim().toLowerCase();
      if (!email.includes("@") || selfEmails.has(email)) continue;
      const prev = latest.get(email);
      if (!prev || message.sentAt > prev) latest.set(email, message.sentAt);
    }
  }

  const byLower = new Map<string, string>();
  for (const key of Object.keys(people)) byLower.set(key.toLowerCase(), key);

  let changed = false;
  const next = { ...people };
  for (const [email, sentAt] of latest) {
    const key = byLower.get(email);
    if (!key) continue;
    const person = next[key]!;
    const kept = laterStamp(person.lastEmailedAt, sentAt);
    if (kept === person.lastEmailedAt) continue;
    next[key] = { ...person, lastEmailedAt: kept };
    changed = true;
  }
  return { people: changed ? next : people, changed };
}
