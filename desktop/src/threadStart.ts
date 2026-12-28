import { companyDomain, iconHost } from "./contactDomain.ts";
import { givenNameFrom } from "./person.ts";
import type { Conversation, Person } from "./types.ts";

export type ThreadStartHistory = {
  earlierCount: number;
  lastAt: string | null;
};

export type ThreadStartCopy = {
  kind: "solo" | "group";
  title: string;
  meta: string | null;
  historyLead: string;
  historyLink: boolean;
  lastOn: string | null;
};

const SKIP_MAILBOX = new Set(["trash", "spam"]);

export function threadStartOtherEmails(
  participantEmails: readonly string[],
  selfEmails: ReadonlySet<string>,
  skipEmail: (email: string) => boolean = () => false,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of participantEmails) {
    const email = raw.trim().toLowerCase();
    if (!email || selfEmails.has(email) || skipEmail(email) || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function otherSet(emails: readonly string[], selfEmails: ReadonlySet<string>): Set<string> {
  return new Set(threadStartOtherEmails(emails, selfEmails));
}

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const item of left) {
    if (!right.has(item)) return false;
  }
  return true;
}

function countsAsHistory(conversation: Pick<Conversation, "id" | "mailbox" | "forwardParentID">, currentID: string): boolean {
  if (conversation.id === currentID) return false;
  if (conversation.forwardParentID) return false;
  if (SKIP_MAILBOX.has(conversation.mailbox)) return false;
  return true;
}

/** Earlier threads with this person, or with this exact group. */
export function threadStartHistory(
  current: Pick<Conversation, "id" | "participantEmails">,
  conversations: readonly Pick<Conversation, "id" | "mailbox" | "participantEmails" | "lastMessageAt" | "forwardParentID">[],
  selfEmails: ReadonlySet<string>,
): ThreadStartHistory {
  const others = threadStartOtherEmails(current.participantEmails, selfEmails);
  if (others.length === 0) return { earlierCount: 0, lastAt: null };
  const group = others.length > 1;
  const wanted = new Set(others);
  let earlierCount = 0;
  let lastAt: string | null = null;
  for (const conversation of conversations) {
    if (!countsAsHistory(conversation, current.id)) continue;
    const theirs = otherSet(conversation.participantEmails, selfEmails);
    const hit = group ? sameSet(theirs, wanted) : theirs.has(others[0]!);
    if (!hit) continue;
    earlierCount += 1;
    if (!lastAt || conversation.lastMessageAt > lastAt) lastAt = conversation.lastMessageAt;
  }
  return { earlierCount, lastAt };
}

export function threadStartLastOn(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
}

export function threadStartMeta(person: Pick<Person, "email" | "title" | "company" | "website" | "displayEmail">): string | null {
  const email = person.displayEmail || person.email;
  const host = iconHost(email, person.website) || companyDomain(email);
  const place = host || email;
  const parts = [place, person.title?.trim(), person.company?.trim()].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" · ") : null;
}

export function threadStartGroupTitle(people: readonly Pick<Person, "name">[]): string {
  const names = people.map((person) => person.name.trim()).filter(Boolean);
  if (names.length === 0) return "";
  if (names.length <= 2) return names.join(", ");
  return `${names[0]}, ${names[1]}, +${names.length - 2}`;
}

export function threadStartCopy(
  people: readonly Person[],
  history: ThreadStartHistory,
  now = new Date(),
): ThreadStartCopy | null {
  if (people.length === 0) return null;
  const lastOn = history.lastAt ? threadStartLastOn(history.lastAt, now) : "";
  if (people.length === 1) {
    const person = people[0]!;
    const first = givenNameFrom(person.name) || person.name;
    if (history.earlierCount <= 0) {
      return {
        kind: "solo",
        title: person.name,
        meta: threadStartMeta(person),
        historyLead: `First email from ${first}`,
        historyLink: false,
        lastOn: null,
      };
    }
    const noun = history.earlierCount === 1 ? "thread" : "threads";
    return {
      kind: "solo",
      title: person.name,
      meta: threadStartMeta(person),
      historyLead: `${history.earlierCount} earlier ${noun}`,
      historyLink: true,
      lastOn: lastOn || null,
    };
  }
  if (history.earlierCount <= 0) {
    return {
      kind: "group",
      title: threadStartGroupTitle(people),
      meta: null,
      historyLead: "First email with this group",
      historyLink: false,
      lastOn: null,
    };
  }
  const noun = history.earlierCount === 1 ? "time" : "times";
  return {
    kind: "group",
    title: threadStartGroupTitle(people),
    meta: null,
    historyLead: `You've emailed this group ${history.earlierCount} ${noun}`,
    historyLink: false,
    lastOn: lastOn || null,
  };
}
