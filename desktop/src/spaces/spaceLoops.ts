import type { Conversation, Message, Person } from "../types";
import { isAutomatedAddress, normalizeAddress } from "./spaceRules.ts";
import { displayName } from "./spacePeople.ts";

export const DAY_MS = 86_400_000;

export type OpenLoop = {
  conversationID: string;
  direction: "you-owe" | "they-owe";
  /** Short task line: the ask itself when we can find it, otherwise the subject. */
  title: string;
  /** "Carly Ruiz asked Dec 5" / "Ashley Moore said “by Friday” on Dec 3" / "You asked Dec 2". */
  detail: string;
  /** Who the avatar shows. */
  personEmail: string;
  days: number;
  since: string;
};

const ASK = /(\?|\b(can|could|would|will) you\b|\bplease\b|\blet me know\b|\bcan we\b|\bneed you to\b|\bsend (me|over|us)\b)/i;
const PROMISE = /\b(i['’]?ll|i will|we['’]?ll|we will|will send|will get|going to send)\b/i;
const DEADLINE = /\b(by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|eod|end of (?:day|week)|next week|the \d{1,2}(?:st|nd|rd|th)?))\b/i;

function firstSentenceMatching(text: string, pattern: RegExp): string | null {
  const sentences = text.replace(/\s+/g, " ").split(/(?<=[.?!])\s+/);
  return sentences.find((sentence) => pattern.test(sentence))?.trim() ?? null;
}

/** "Can you send the updated rev-share model (v4)?" -> "Send the updated rev-share model (v4)". */
export function askToTask(sentence: string): string {
  let text = sentence.trim().replace(/[?.!]+$/, "");
  text = text.replace(/^(hey|hi|hello)[^,]*,\s*/i, "");
  text = text.replace(/^(so |and |also |ok,? )/i, "");
  text = text.replace(/^(can|could|would|will) (you|we)( please)?\s+/i, "");
  text = text.replace(/^please\s+/i, "");
  text = text.replace(/^(let me know|lmk)\s+(if|when|whether)\s+/i, "Confirm ");
  text = text.replace(/\s+(for me|please)$/i, "");
  if (!text) return sentence.trim();
  return text[0].toUpperCase() + text.slice(1);
}

function cleanSubject(subject: string): string {
  return subject.replace(/^((re|fwd?|fw)\s*:\s*)+/i, "").trim() || "(no subject)";
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function bodyText(message: Message): string {
  return message.body.replace(/<[^>]+>/g, " ");
}

/**
 * Who owes the next reply on each thread, from the last real message. Their question -> you owe
 * them. Your question, or their promise with a deadline -> they owe you. Drafts, scheduled sends
 * and automated senders never open a loop. Oldest first, like the mockup.
 */
export function openLoops(args: {
  threads: Conversation[];
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  self: ReadonlySet<string>;
  now: number;
}): { youOwe: OpenLoop[]; theyOwe: OpenLoop[] } {
  const youOwe: OpenLoop[] = [];
  const theyOwe: OpenLoop[] = [];
  for (const thread of args.threads) {
    if (thread.mailbox === "trash" || thread.mailbox === "spam" || thread.mailbox === "drafts") continue;
    const list = (args.messages[thread.id] ?? []).filter((m) => !m.isDraft && !m.scheduledAt && !m.reaction?.emoji);
    const last = list.length
      ? list.reduce((a, b) => (Date.parse(b.sentAt) >= Date.parse(a.sentAt) ? b : a))
      : null;
    const from = normalizeAddress(last?.from ?? thread.lastFrom ?? "");
    if (!from) continue;
    const text = last ? bodyText(last) : (thread.preview ?? "");
    const since = last?.sentAt ?? thread.lastMessageAt;
    const days = Math.max(0, Math.floor((args.now - Date.parse(since)) / DAY_MS));
    const fromSelf = args.self.has(from) || Boolean(last?.fromSelf);
    if (fromSelf) {
      const ask = firstSentenceMatching(text, ASK);
      if (!ask) continue;
      const to = last?.recipientEmails.map(normalizeAddress).find((e) => !args.self.has(e)) ?? thread.participantEmails.map(normalizeAddress).find((e) => !args.self.has(e));
      if (!to) continue;
      theyOwe.push({
        conversationID: thread.id,
        direction: "they-owe",
        title: cleanSubject(thread.localTitle || thread.subject),
        detail: `You asked ${shortDate(since)}`,
        personEmail: to,
        days,
        since,
      });
      continue;
    }
    if (isAutomatedAddress(from)) continue;
    const name = displayName(from, args.people, list);
    const ask = firstSentenceMatching(text, ASK);
    if (ask) {
      youOwe.push({
        conversationID: thread.id,
        direction: "you-owe",
        title: askToTask(ask),
        detail: `${name} asked ${shortDate(since)}`,
        personEmail: from,
        days,
        since,
      });
      continue;
    }
    const promise = firstSentenceMatching(text, PROMISE);
    if (promise) {
      const deadline = DEADLINE.exec(promise)?.[1];
      theyOwe.push({
        conversationID: thread.id,
        direction: "they-owe",
        title: cleanSubject(thread.localTitle || thread.subject),
        detail: deadline ? `${name} said “${deadline}” on ${shortDate(since)}` : `${name} said they would, ${shortDate(since)}`,
        personEmail: from,
        days,
        since,
      });
    }
  }
  const oldestFirst = (a: OpenLoop, b: OpenLoop) => Date.parse(a.since) - Date.parse(b.since);
  return { youOwe: youOwe.sort(oldestFirst), theyOwe: theyOwe.sort(oldestFirst) };
}

export function daysLabel(days: number): string {
  if (days <= 0) return "Today";
  return `${days} ${days === 1 ? "day" : "days"}`;
}
