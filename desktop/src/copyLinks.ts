import { pushActionToast } from "./actionToast.ts";
import { desktopAPI } from "./desktopApi.ts";
import { canCopyThreadLink, latestLinkableMessage, messageLink, threadLink } from "./mailLinks.ts";
import type { Conversation, Message } from "./types";

/** Session cache for ids fetched lazily, so a second copy never spends quota. Keyed by message id. */
const fetched = new Map<string, string>();

async function write(url: string, label: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    pushActionToast({ verb: `Copied ${label}`, undoable: false });
    return true;
  } catch {
    pushActionToast({ verb: `Could not copy ${label}`, undoable: false, tone: "error" });
    return false;
  }
}

export function copyThreadLink(conversation: Conversation | undefined | null): Promise<boolean> {
  const url = conversation && canCopyThreadLink(conversation) ? threadLink(conversation.gmailThreadID) : null;
  if (!url) {
    pushActionToast({ verb: "No Gmail link for this thread", undoable: false, tone: "error" });
    return Promise.resolve(false);
  }
  return write(url, "thread link");
}

/** The Message-ID is stored by the metadata sync. A message without one costs a single 20-unit fetch, once. */
export async function copyMessageLink(conversationID: string, message: Message | null | undefined): Promise<boolean> {
  if (!message) {
    pushActionToast({ verb: "No message to link", undoable: false, tone: "error" });
    return false;
  }
  let id: string | null | undefined = message.rfcMessageID ?? fetched.get(message.id);
  if (!id) {
    try {
      id = (await desktopAPI()?.messageRfcID?.(conversationID, message.id)) ?? null;
    } catch {
      id = null;
    }
    if (id) fetched.set(message.id, id);
  }
  const url = messageLink(id);
  if (!url) {
    pushActionToast({ verb: "No message link available yet", undoable: false, tone: "error" });
    return false;
  }
  return write(url, "message link");
}

export function copyLatestMessageLink(conversationID: string, messages: Message[]): Promise<boolean> {
  return copyMessageLink(conversationID, latestLinkableMessage(messages));
}

export const COPY_SHORTCUT_TARGETS = [
  { id: "thread", label: "Thread link" },
  { id: "latest-message", label: "Latest message link" },
  { id: "sender", label: "Sender email" },
  { id: "recipients", label: "Recipients" },
  { id: "subject", label: "Subject" },
] as const;

export type CopyShortcutTarget = (typeof COPY_SHORTCUT_TARGETS)[number]["id"];

const COPY_SHORTCUT_IDS = COPY_SHORTCUT_TARGETS.map((item) => item.id);

export function isCopyShortcutTarget(value: string): value is CopyShortcutTarget {
  return (COPY_SHORTCUT_IDS as readonly string[]).includes(value);
}

/** What ⇧⌘C copies. Thread link unless the shortcut row says otherwise. */
export function copyForShortcut(
  target: CopyShortcutTarget,
  conversation: Conversation | undefined | null,
  messages: Message[],
  selfEmails: Set<string>,
): Promise<boolean> {
  if (!conversation) {
    pushActionToast({ verb: "No thread to copy", undoable: false, tone: "error" });
    return Promise.resolve(false);
  }
  if (target === "latest-message") return copyLatestMessageLink(conversation.id, messages);
  if (target === "sender") {
    return copyText(senderEmailForCopy(conversation, messages, selfEmails) ?? "", "sender email");
  }
  if (target === "recipients") {
    return copyText(recipientEmailsForCopy(conversation, messages, selfEmails).join(", "), "recipients");
  }
  if (target === "subject") return copyText(conversation.subject, "subject");
  return copyThreadLink(conversation);
}

export function copyText(text: string, label: string): Promise<boolean> {
  const value = text.trim();
  if (!value) {
    pushActionToast({ verb: `Nothing to copy for ${label}`, undoable: false, tone: "error" });
    return Promise.resolve(false);
  }
  return write(value, label);
}

/** The address a "copy sender" action should write. Prefers someone other than you. */
export function senderEmailForCopy(
  conversation: Pick<Conversation, "participantEmails">,
  messages: Message[],
  selfEmails: Set<string>,
  message?: Message | null,
): string | null {
  const fromMessage = message?.from?.trim();
  if (fromMessage) return fromMessage;
  const sent = messages
    .filter((item) => !item.isDraft && !item.scheduledAt && item.from?.trim())
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
  const other = sent.find((item) => !selfEmails.has(item.from.trim().toLowerCase()));
  if (other) return other.from.trim();
  const participant = conversation.participantEmails.find((email) => {
    const value = email.trim();
    return value && !selfEmails.has(value.toLowerCase());
  });
  if (participant) return participant.trim();
  if (sent[0]?.from?.trim()) return sent[0].from.trim();
  const any = conversation.participantEmails.find((email) => email.trim());
  return any?.trim() || null;
}

/** To-line for the message in hand, or the latest message. Falls back to everyone except the sender. */
export function recipientEmailsForCopy(
  conversation: Pick<Conversation, "participantEmails">,
  messages: Message[],
  selfEmails: Set<string>,
  message?: Message | null,
): string[] {
  const listed = (message ?? latestLinkableMessage(messages))?.recipientEmails ?? [];
  const fromList = uniqueEmails(listed);
  if (fromList.length) return fromList;
  const sender = senderEmailForCopy(conversation, messages, selfEmails, message)?.toLowerCase();
  return uniqueEmails(conversation.participantEmails).filter((email) => email.toLowerCase() !== sender);
}

function uniqueEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const email = raw.trim();
    const key = email.toLowerCase();
    if (!email || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}
