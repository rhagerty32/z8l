import type { Conversation, Message, Person } from "../types";
import type { SpaceRules } from "./spaceTypes";
import { includedBy, isAutomatedAddress, isExcluded, normalizeAddress } from "./spaceRules.ts";
import { threadAddresses } from "./spaceMatch.ts";

export type SpaceMember = {
  email: string;
  name: string;
  matchedBy: { kind: "email" } | { kind: "domain"; domain: string };
  /** ISO time of the newest thread they are on, or null when they are only in the rules. */
  lastContact: string | null;
  threads: number;
};

export type SpaceOutsider = {
  email: string;
  name: string;
  threads: number;
  /** Who first put them on a thread ("CC'd by Carly Ruiz"), when the headers are loaded. */
  loopedInBy: string | null;
  /** True when they were on To rather than CC. We only know To/CC together, so this is "added by". */
  lastSeen: string;
};

export type SpaceRoster = { members: SpaceMember[]; outsiders: SpaceOutsider[] };

/** A display name: the saved contact, then the From header name, then the address's local part. */
export function displayName(email: string, people: Record<string, Person>, messages: Message[] = []): string {
  const person = people[email] ?? people[email.toLowerCase()];
  if (person?.name && person.name !== email) return person.name;
  for (const message of messages) {
    if (normalizeAddress(message.from) === email && message.fromName && !message.fromShared) return message.fromName;
  }
  const local = email.slice(0, email.indexOf("@"));
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

function firstSenderOf(email: string, messages: Message[]): string | null {
  const sorted = [...messages].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
  for (const message of sorted) {
    if (normalizeAddress(message.from) === email) return null;
    if (message.recipientEmails.some((to) => normalizeAddress(to) === email)) return normalizeAddress(message.from);
  }
  return null;
}

/**
 * Split everyone on a Space's threads: members (matched by a domain or email rule and not excluded)
 * and outsiders who were looped in. Explicit emails show as members even before a thread has them.
 * Muted outsiders and automated senders are left out of the second list.
 */
export function splitRoster(args: {
  rules: SpaceRules;
  muted: string[];
  threads: Conversation[];
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  self: ReadonlySet<string>;
}): SpaceRoster {
  const { rules, threads, messages, people, self } = args;
  const muted = new Set(args.muted.map(normalizeAddress));
  const memberStats = new Map<string, { last: string; threads: number }>();
  const outsiderStats = new Map<string, { last: string; threads: number; loopedInBy: string | null }>();
  const allMessages: Message[] = [];
  for (const thread of threads) {
    const list = messages[thread.id] ?? [];
    allMessages.push(...list);
    for (const email of threadAddresses(thread, list)) {
      if (self.has(email)) continue;
      const excluded = isExcluded(email, rules);
      if (includedBy(email, rules) && !excluded) {
        const stat = memberStats.get(email) ?? { last: thread.lastMessageAt, threads: 0 };
        stat.threads += 1;
        if (Date.parse(thread.lastMessageAt) > Date.parse(stat.last)) stat.last = thread.lastMessageAt;
        memberStats.set(email, stat);
      } else if (!excluded && !muted.has(email) && !isAutomatedAddress(email)) {
        const stat = outsiderStats.get(email) ?? { last: thread.lastMessageAt, threads: 0, loopedInBy: null };
        stat.threads += 1;
        if (Date.parse(thread.lastMessageAt) > Date.parse(stat.last)) stat.last = thread.lastMessageAt;
        stat.loopedInBy ??= firstSenderOf(email, list);
        outsiderStats.set(email, stat);
      }
    }
  }
  for (const email of rules.emails) {
    if (!memberStats.has(email) && !isExcluded(email, rules)) memberStats.set(email, { last: "", threads: 0 });
  }
  const members: SpaceMember[] = [...memberStats].map(([email, stat]) => ({
    email,
    name: displayName(email, people, allMessages),
    matchedBy: includedBy(email, rules)!,
    lastContact: stat.last || null,
    threads: stat.threads,
  }));
  members.sort((a, b) => b.threads - a.threads || a.name.localeCompare(b.name));
  const outsiders: SpaceOutsider[] = [...outsiderStats].map(([email, stat]) => ({
    email,
    name: displayName(email, people, allMessages),
    threads: stat.threads,
    loopedInBy: stat.loopedInBy ? displayName(stat.loopedInBy, people, allMessages) : null,
    lastSeen: stat.last,
  }));
  outsiders.sort((a, b) => b.threads - a.threads || Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
  return { members, outsiders };
}

/** "Today", "Yesterday", "2 days ago", then a short date. */
export function lastContactLabel(iso: string | null, now: number): string {
  if (!iso) return "No mail yet";
  const then = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(then)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 5) return `${days} days ago`;
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
