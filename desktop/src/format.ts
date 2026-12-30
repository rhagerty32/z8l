import { editorPlainText } from "./editorSettings.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { bubbleName, initialsFrom, selfEmailSet } from "./person.ts";
import { listPreviewText, presentReactionPreview } from "./reactionPreview.ts";
import { visibleThreadMessages } from "./reactionRules.ts";
import type { Account, Conversation, Message, Person } from "./types";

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
  // The Google profile is the signed-in person even when mail goes out under
  // an alias (e.g. a work address), so its photo applies to every self face.
  const sessionPhoto = google?.pictureURL;
  return {
    ...base,
    name: saved?.name || base.name,
    initials: saved?.initials || base.initials,
    color: saved?.color || base.color,
    pictureURL: saved?.pictureURL || sessionPhoto,
  };
}

/** A self Person with the account photo filled in when the contact record
 *  has none — bubbles/list faces resolve self from people, which often
 *  lacks the Google profile picture the sidebar shows. */
export function withAccountPhoto(
  person: Person,
  account: Account | null | undefined,
  google: { displayName: string; email: string; pictureURL?: string } | null | undefined,
  people: Record<string, Person> = {},
): Person {
  if (person.pictureURL) return person;
  const self = accountAvatarPerson(account, google, people);
  return self?.pictureURL ? { ...person, pictureURL: self.pictureURL } : person;
}

export function personForEmail(
  people: Record<string, Person>,
  email: string,
  fallback?: Person,
): Person | undefined {
  return people[email.toLowerCase()] ?? people[email] ?? fallback;
}

export { initialsFrom };

/** What a thread row needs to name people: the account, the Google profile, the roster. */
export type RowPeople = {
  account: Account | null;
  google: { email: string; displayName: string; pictureURL?: string } | null;
  people: Record<string, Person>;
};

/** The people a thread row shows: everyone but you, or you when the thread is only yours. */
export function rowPeopleFor(state: RowPeople, conversation: Conversation): Person[] {
  const self = selfEmailSet(state.account, state.google?.email);
  const others = conversation.participantEmails
    .filter((email) => !self.has(email.toLowerCase()))
    .map((email) => personForEmail(state.people, email))
    .filter((person): person is Person => Boolean(person));
  if (others.length > 0) return others;
  if (state.account) {
    return [
      withAccountPhoto(
        personForEmail(state.people, state.account.email, accountPerson(state.account)) ??
          accountPerson(state.account),
        state.account,
        state.google,
        state.people,
      ),
    ];
  }
  return [];
}

/** The sender line for a thread row: one name, two first names, or "A, B +n". */
export function listSenderName(state: RowPeople, conversation: Conversation, last?: Message): string {
  const people = rowPeopleFor(state, conversation);
  if (people.length === 0) return "You";
  const first = (person: Person) => person.name.split(/\s+/)[0] || person.name;
  if (people.length === 1) {
    const person = people[0];
    const message =
      last ??
      (conversation.lastFrom
        ? { from: conversation.lastFrom, fromName: conversation.lastFromName }
        : undefined);
    if (message && message.from.toLowerCase() === person.email.toLowerCase()) {
      return bubbleName(message, person);
    }
    return person.name;
  }
  if (people.length === 2) return `${first(people[0])}, ${first(people[1])}`;
  return `${first(people[0])}, ${first(people[1])} +${people.length - 2}`;
}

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

/** True when two stamps fall in the same local minute. */
export function sameClockMinute(a: string, b: string): boolean {
  const left = new Date(a);
  const right = new Date(b);
  if (!Number.isFinite(left.getTime()) || !Number.isFinite(right.getTime())) return false;
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate() &&
    left.getHours() === right.getHours() &&
    left.getMinutes() === right.getMinutes()
  );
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
  const last = allMessages.at(-1);
  if (last?.reaction?.emoji) return listPreviewText(allMessages);
  const messages = visibleThreadMessages(allMessages);
  const visible = messages.at(-1);
  if (!visible) return "";
  return decodeHtmlEntities(editorPlainText(visible.body)).replace(/\s+/g, " ").trim();
}

export { presentReactionPreview };

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
