import { isSenderMuted, isThreadMuted } from "./appPrefs";
import { normalizeEmail } from "./teamAlignment";
import type { Conversation, Message } from "./types";

/** Waiting on a reply older than this is noise unless the thread is pinned. */
export const WAITING_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const AUTOMATED_LOCAL =
  /^(noreply|no-?reply|no_reply|donotreply|do-?not-?reply|mailer-daemon|mailerdaemon|postmaster|bounce|bounces|notifications?|notify|newsletter|mailer|daemon|robot|automated?|calendar-notification|invites?|updates?|digest|news)$/i;

const AUTOMATED_DOMAINS = new Set([
  "notifications.github.com",
  "noreply.github.com",
  "email.linear.app",
  "linear.app",
  "discord.com",
  "discordmail.com",
  "discordapp.com",
  "calendar.google.com",
  "calendar-server.google.com",
  "group.calendar.google.com",
]);

const CALENDAR_ACK =
  /^(accepted|declined|tentative|invitation|updated invitation|canceled invitation|cancelled invitation|canceled event|cancelled event)\b/i;

export type WaitingContext = {
  accountEmail?: string | null;
  googleEmail?: string | null;
  messages: Record<string, Message[]>;
  now?: number;
};

export function selfEmailSet(ctx: WaitingContext): Set<string> {
  const emails = new Set<string>();
  if (ctx.accountEmail) emails.add(normalizeEmail(ctx.accountEmail));
  if (ctx.googleEmail) emails.add(normalizeEmail(ctx.googleEmail));
  return emails;
}

export function looksAutomatedEmail(email: string): boolean {
  const key = normalizeEmail(email);
  const at = key.lastIndexOf("@");
  if (at <= 0) return true;
  const local = key.slice(0, at);
  const domain = key.slice(at + 1);
  if (AUTOMATED_LOCAL.test(local)) return true;
  if (local.includes("noreply") || local.includes("no-reply") || local.includes("no_reply")) return true;
  if (local.includes("mailer-daemon")) return true;
  if (AUTOMATED_DOMAINS.has(domain)) return true;
  if (domain.endsWith(".linear.app")) return true;
  if (domain.endsWith(".github.com") && (local === "notifications" || local === "noreply")) return true;
  if (domain.endsWith("linkedin.com") && (local.includes("noreply") || local === "updates" || local.startsWith("messages-"))) {
    return true;
  }
  if (domain.includes("discord") && (local.includes("noreply") || local.includes("notify"))) return true;
  return false;
}

function looksCalendarAck(conversation: Conversation, last: Message): boolean {
  if (CALENDAR_ACK.test(conversation.subject.trim())) return true;
  if (CALENDAR_ACK.test(last.body.trim().slice(0, 80))) return true;
  const ics = last.attachments.some((file) => file.filename.toLowerCase().endsWith(".ics"));
  if (ics && /\b(accepted|declined|tentative)\b/i.test(conversation.subject)) return true;
  return false;
}

function counterparties(conversation: Conversation, last: Message, selves: Set<string>): string[] {
  const raw = last.recipientEmails.length > 0 ? last.recipientEmails : conversation.participantEmails;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const email of raw) {
    const key = normalizeEmail(email);
    if (!key || selves.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  if (out.length > 0) return out;
  for (const email of conversation.participantEmails) {
    const key = normalizeEmail(email);
    if (!key || selves.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function isWaitingConversation(conversation: Conversation, ctx: WaitingContext): boolean {
  if (conversation.mailbox !== "inbox" && conversation.mailbox !== "sent") return false;
  if (isThreadMuted(conversation.id)) return false;

  const messages = ctx.messages[conversation.id] ?? [];
  const last = messages.at(-1);
  if (!last) return false;

  const selves = selfEmailSet(ctx);
  if (selves.size === 0) return false;
  if (!selves.has(normalizeEmail(last.from))) return false;
  if (looksCalendarAck(conversation, last)) return false;

  const others = counterparties(conversation, last, selves);
  const humans = others.filter((email) => !looksAutomatedEmail(email) && !isSenderMuted(email));
  if (humans.length === 0) return false;

  if (conversation.pinnedAt) return true;
  const now = ctx.now ?? Date.now();
  const lastAt = new Date(conversation.lastMessageAt).getTime();
  if (!Number.isFinite(lastAt)) return false;
  return now - lastAt <= WAITING_WINDOW_MS;
}
