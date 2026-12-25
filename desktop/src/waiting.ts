import { useSyncExternalStore } from "react";
import { faceMessages } from "./conversationFace";
import { isSenderMuted, isThreadMuted } from "./appPrefs";
import { stripQuotedHistory } from "./emailLayout";
import { normalizeEmail } from "./teamAlignment";
import { looksLikeNoReplyNote } from "./waitingNote";
import type { Conversation, Message } from "./types";
import {
  claimLegacyStorage,
  localStateAccount,
  scopedStorageKey,
  subscribeLocalStateAccount,
} from "./localStateAccount.ts";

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
  /** Send-as aliases: mail sent from an alias is still waiting on a reply. */
  selfEmails?: readonly string[] | null;
  messages: Record<string, Message[]>;
  now?: number;
};

export function selfEmailSet(ctx: WaitingContext): Set<string> {
  const emails = new Set<string>();
  if (ctx.accountEmail) emails.add(normalizeEmail(ctx.accountEmail));
  if (ctx.googleEmail) emails.add(normalizeEmail(ctx.googleEmail));
  for (const email of ctx.selfEmails ?? []) {
    if (email) emails.add(normalizeEmail(email));
  }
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
  // Cc/Bcc recipients are not who owes the reply. Prefer the To header; when
  // only the merged recipient list is known, subtract the Cc/Bcc addresses.
  const ccBcc = new Set([...(last.ccEmails ?? []), ...(last.bccEmails ?? [])].map(normalizeEmail));
  const raw =
    last.toEmails && last.toEmails.length > 0
      ? last.toEmails
      : last.recipientEmails.filter((email) => !ccBcc.has(normalizeEmail(email)));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const email of raw) {
    const key = normalizeEmail(email);
    if (!key || selves.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  if (out.length > 0) return out;
  // The message named its recipients and none was a To counterparty (Cc-only
  // or self-only): participants would resurrect the Cc as who owes a reply.
  if (last.recipientEmails.length > 0 || (last.toEmails?.length ?? 0) > 0 || ccBcc.size > 0) return out;
  for (const email of conversation.participantEmails) {
    const key = normalizeEmail(email);
    if (!key || selves.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export type WaitingStatus = "waiting" | "dismissed";

function isWaitingCandidate(conversation: Conversation, ctx: WaitingContext): Message | null {
  // Archived threads still wait on a reply; trash/spam/drafts do not.
  if (conversation.mailbox !== "inbox" && conversation.mailbox !== "sent" && conversation.mailbox !== "archive") {
    return null;
  }
  if (isThreadMuted(conversation.id)) return null;

  const stored = ctx.messages[conversation.id] ?? [];
  // A draft or scheduled send on top is not a sent message yet, and a bare
  // reaction is not the reply that ends the wait.
  const last =
    [...stored].reverse().find((message) => !message.isDraft && !message.scheduledAt && !message.scheduleId && !message.reaction?.emoji) ??
    faceMessages(conversation).find((message) => !message.isDraft && !message.scheduledAt);
  if (!last) return null;

  const selves = selfEmailSet(ctx);
  if (selves.size === 0 && !last.fromSelf) return null;
  if (!last.fromSelf && !selves.has(normalizeEmail(last.from))) return null;
  if (looksCalendarAck(conversation, last)) return null;
  if (looksLikeNoReplyNote(stripQuotedHistory(last.body || last.htmlBody || ""))) return null;

  const others = counterparties(conversation, last, selves);
  const humans = others.filter((email) => !looksAutomatedEmail(email) && !isSenderMuted(email));
  if (humans.length === 0) return null;

  if (conversation.pinnedAt) return last;
  const now = ctx.now ?? Date.now();
  // The wait started when the sent message went out, not when a later draft
  // autosave bumped the thread date.
  const lastAt = new Date(last.sentAt || conversation.lastMessageAt).getTime();
  if (!Number.isFinite(lastAt)) return null;
  if (now - lastAt > WAITING_WINDOW_MS) return null;
  return last;
}

export function waitingStatus(conversation: Conversation, ctx: WaitingContext): WaitingStatus | null {
  const last = isWaitingCandidate(conversation, ctx);
  if (!last) return null;
  return isWaitingEpisodeDismissed(conversation.id, last.sentAt) ? "dismissed" : "waiting";
}

export function isWaitingConversation(conversation: Conversation, ctx: WaitingContext): boolean {
  return waitingStatus(conversation, ctx) === "waiting";
}

const DISMISS_KEY = "z8l.waitingDismissed";

const dismissListeners = new Set<() => void>();
let dismissedAt: Record<string, number> = loadDismissed();

function loadDismissed(): Record<string, number> {
  try {
    const raw = localStorage.getItem(scopedStorageKey(DISMISS_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const next: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) next[id] = value;
    }
    return next;
  } catch {
    return {};
  }
}

function persistDismissed(next: Record<string, number>) {
  if (!localStateAccount()) return;
  try {
    localStorage.setItem(scopedStorageKey(DISMISS_KEY), JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

function emitDismissed() {
  for (const listener of dismissListeners) listener();
}

subscribeLocalStateAccount((account, previous) => {
  if (account && !previous) claimLegacyStorage(DISMISS_KEY);
  dismissedAt = account ? loadDismissed() : {};
  emitDismissed();
});

function commitDismissed(next: Record<string, number>) {
  dismissedAt = next;
  persistDismissed(next);
  emitDismissed();
}

export function subscribeWaitingDismiss(listener: () => void) {
  dismissListeners.add(listener);
  return () => dismissListeners.delete(listener);
}

export function getWaitingDismissed(): Record<string, number> {
  return dismissedAt;
}

export function useWaitingDismissed() {
  return useSyncExternalStore(subscribeWaitingDismiss, getWaitingDismissed, getWaitingDismissed);
}

export function waitingDismissedIDs(): string[] {
  return Object.keys(dismissedAt);
}

export function isWaitingEpisodeDismissed(id: string, lastSentAt: string): boolean {
  const at = dismissedAt[id];
  if (at == null) return false;
  const lastAt = new Date(lastSentAt).getTime();
  if (!Number.isFinite(lastAt)) return false;
  return lastAt <= at;
}

export function dismissWaiting(id: string, lastSentAt?: string) {
  const lastAt = lastSentAt ? new Date(lastSentAt).getTime() : Number.NaN;
  const at = Number.isFinite(lastAt) ? Math.max(Date.now(), lastAt) : Date.now();
  commitDismissed({ ...dismissedAt, [id]: at });
}

export function clearWaitingDismiss(id: string) {
  if (dismissedAt[id] == null) return;
  const next = { ...dismissedAt };
  delete next[id];
  commitDismissed(next);
}
