import { personForEmail } from "./format.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { isOwnMessage, selfEmailSet } from "./person.ts";
import type { Account, Conversation, Message, Person } from "./types.ts";

const THREAD_LIMIT = 20_000;

export function ticktickRespondTitle(sender: string): string {
  const name = sender.trim();
  return name ? `Respond to ${name}` : "Respond to this thread";
}

export function ticktickSenderName(
  conversation: Conversation,
  messages: readonly Message[],
  people: Record<string, Person>,
  account: Account | null | undefined,
): string {
  const self = selfEmailSet(account);
  const inbound = [...messages]
    .reverse()
    .find((message) => !message.isDraft && !message.reaction?.emoji && !isOwnMessage(message, self));
  const email = (
    inbound?.from ||
    conversation.participantEmails.find((item) => !self.has(item.toLowerCase())) ||
    conversation.lastFrom ||
    ""
  ).trim();
  const fromName = inbound?.fromName?.trim();
  if (fromName) return fromName;
  const person = email ? personForEmail(people, email) : undefined;
  if (person?.name.trim()) return person.name.trim();
  if (email.includes("@")) return email.split("@")[0] ?? "";
  return email;
}

function messageText(message: Message): string {
  const raw = message.htmlBody?.trim() || message.body || "";
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function ticktickTaskContent({
  subject,
  link,
  notes,
  thread,
}: {
  subject: string;
  link: string | null;
  notes?: string;
  thread?: string;
}): string {
  const parts = [notes?.trim() ?? "", subject, link ?? "", thread?.trim() ?? ""];
  return parts.filter(Boolean).join("\n\n");
}

export function ticktickThreadContents(messages: readonly Message[], people: Record<string, Person>): string {
  const blocks: string[] = [];
  for (const message of messages) {
    if (message.isDraft || message.reaction?.emoji) continue;
    const who = message.fromName?.trim() || personForEmail(people, message.from)?.name || message.from;
    const text = messageText(message) || "(No text)";
    blocks.push(`${who}\n${text}`);
  }
  const joined = blocks.join("\n\n");
  return joined.length > THREAD_LIMIT ? `${joined.slice(0, THREAD_LIMIT).trimEnd()}\n…` : joined;
}
