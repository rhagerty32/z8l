import { editorPlainText } from "./editorSettings.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { initialsFrom } from "./person.ts";
import { visibleThreadMessages } from "./reactionRules.ts";
import type { Account, Conversation, Message, Person } from "./types";

const COLORS: Record<Person["color"], { fill: string; on: string }> = {
  gray: { fill: "#8e8e93", on: "#1c1c1e" },
  purple: { fill: "#af52de", on: "#fff" },
  green: { fill: "#34c759", on: "#1c1c1e" },
  yellow: { fill: "#ffcc00", on: "#1c1c1e" },
  cyan: { fill: "#32ade6", on: "#1c1c1e" },
  pink: { fill: "#ff2d55", on: "#fff" },
  blue: { fill: "#007aff", on: "#fff" },
  orange: { fill: "#ff9500", on: "#fff" },
  red: { fill: "#ff3b30", on: "#fff" },
};

export function personSwatch(color: Person["color"]) {
  return COLORS[color];
}

export function accountPerson(account: Account, extras?: Partial<Person>): Person {
  return {
    name: account.displayName,
    email: account.email,
    initials: initialsFrom(account.displayName),
    color: account.color,
    ...extras,
  };
}

/** Account chip photo: the saved file if we have one, otherwise the Google profile picture. */
export function accountAvatarPerson(
  account: Account | null | undefined,
  google: { displayName: string; email: string; pictureURL?: string } | null | undefined,
  people: Record<string, Person> = {},
): Person | null {
  const email = account?.email || google?.email;
  if (!email) return null;
  const saved = personForEmail(people, email);
  const base = accountPerson(
    account ?? {
      email,
      displayName: saved?.name || google?.displayName || email,
      color: saved?.color ?? "green",
    },
  );
  const sessionPhoto = google && google.email.toLowerCase() === email.toLowerCase() ? google.pictureURL : undefined;
  return {
    ...base,
    name: saved?.name || base.name,
    initials: saved?.initials || base.initials,
    color: saved?.color || base.color,
    pictureURL: saved?.pictureURL || sessionPhoto,
  };
}

export function personForEmail(
  people: Record<string, Person>,
  email: string,
  fallback?: Person,
): Person | undefined {
  return people[email.toLowerCase()] ?? people[email] ?? fallback;
}

export { initialsFrom };

export function conversationTitle(
  conversation: Conversation,
  people: Record<string, Person>,
  selfEmails: Set<string>,
): string {
  const local = conversation.localTitle?.trim();
  if (local) return local;
  const subject = conversation.subject.trim();
  if (subject) return subject;
  const others = conversation.participantEmails.filter((e) => !selfEmails.has(e));
  if (others.length === 0) return "You";
  return others.map((e) => people[e]?.name ?? e).join(", ");
}

export function bytes(count: number): string {
  const kb = 1024;
  const mb = kb * 1024;
  if (count >= mb) return `${(count / mb).toFixed(1)} MB`;
  if (count >= kb) return `${Math.round(count / kb)} KB`;
  return `${count} B`;
}

export function messageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function scheduledSendLabel(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Scheduled";
  const now = new Date();
  if (sameDay(date, now)) return `Sends ${messageTime(iso)}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (sameDay(date, tomorrow)) return `Sends tomorrow ${messageTime(iso)}`;
  return `Sends ${date.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

export function relativeListTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  if (sameDay(date, now)) return messageTime(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - now.getDay());
  startOfWeek.setHours(0, 0, 0, 0);
  if (date >= startOfWeek) {
    return date.toLocaleDateString(undefined, { weekday: "short" });
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export function dateSeparator(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  if (sameDay(date, now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function snippet(allMessages: Message[]): string {
  const messages = visibleThreadMessages(allMessages);
  const last = messages.at(-1);
  if (!last) return "";
  return decodeHtmlEntities(editorPlainText(last.body)).replace(/\s+/g, " ").trim();
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
