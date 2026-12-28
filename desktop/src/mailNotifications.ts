import { otpCodeInNotice, otpCopiedBody } from "../electron/otpNotice.ts";
import { desktopAPI, type NotificationShowResult } from "./desktopApi";
import {
  conversationTitle,
  initialsFrom,
} from "./format";
import { bubbleName } from "./person";
import { esignDocumentTitle, esignListLine, esignSenderName, parseEsignNotice } from "./esign/parse";
import { getAppPrefs, isSenderMuted, isThreadMuted, requestDesktopNotifications } from "./appPrefs";
import { foldedInboxTabs, inboxHoldsConversation, parkedInboxTabs, skipsHiddenCategory } from "./hiddenNotice";
import { z8lBucketFor } from "./inboxSort";
import { shouldBannerImportant } from "./inboxImportant";
import { shouldShowLocalMailBanner } from "./mailNotificationPolicy";
import type { Conversation, Message, Person } from "./types";

const MAX_BANNERS = 8;

export { shouldShowLocalMailBanner };

/** Cheap check: do not prompt. Mail banners call `showNotification`, which is what the OS prompt is tied to. */
async function desktopNotificationsAllowed(): Promise<boolean> {
  const api = desktopAPI();
  if (api?.notificationAccess) {
    const access = await api.notificationAccess();
    return access.supported && access.permission !== "denied";
  }
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "denied") return false;
  if (Notification.permission === "granted") return true;
  return (await requestDesktopNotifications()) === "granted";
}

let primed = false;
let primedAccount: string | null = null;
const knownIDs = new Set<string>();

function messageIdentity(message: Message): string {
  return message.gmailMessageID || message.id;
}

function collectIdentities(messages: Record<string, Message[]>): Set<string> {
  const ids = new Set<string>();
  for (const list of Object.values(messages)) {
    for (const message of list) ids.add(messageIdentity(message));
  }
  return ids;
}

function personFor(email: string, people: Record<string, Person>): Person {
  const key = email.toLowerCase();
  const existing = people[key] ?? people[email];
  if (existing) return existing;
  const local = key.split("@")[0] ?? key;
  return {
    name: email,
    email: key,
    initials: initialsFrom(local),
    color: "gray",
  };
}

function previewFor(message: Message): string {
  let text = message.body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!text && message.quotedBody) {
    text = message.quotedBody.replace(/\s+/g, " ").trim();
  }
  if (!text && message.attachments[0]) return message.attachments[0].filename;
  if (text.length > 180) return `${text.slice(0, 179)}…`;
  return text;
}

export function personAvatarDataURL(person: Person, size = 128): string | undefined {
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.fillStyle = "#e8e6e0";
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1f2124";
  ctx.font = `600 ${Math.round(size * 0.36)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(person.initials.slice(0, 2), size / 2, size / 2 + size * 0.02);
  try {
    return canvas.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

export function resetMailNotifications() {
  primed = false;
  primedAccount = null;
  knownIDs.clear();
}

/** Re-prime (no banners) when the account changes under us. */
function accountChanged(accountEmail: string | null): boolean {
  const account = accountEmail?.toLowerCase() ?? null;
  if (!primed) {
    primedAccount = account;
    return false;
  }
  if (account === primedAccount) return false;
  primedAccount = account;
  knownIDs.clear();
  return true;
}

export function ingestMailSnapshot(input: {
  signedIn: boolean;
  accountEmail: string | null;
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
}) {
  if (!input.signedIn) {
    resetMailNotifications();
    return;
  }
  const nextKnown = collectIdentities(input.messages);
  if (accountChanged(input.accountEmail) || !primed) {
    primed = true;
    knownIDs.clear();
    for (const id of nextKnown) knownIDs.add(id);
    return;
  }
  // Capture what was known BEFORE this snapshot. notifyNewMail awaits IPC
  // before filtering; reading the live knownIDs there always found the new
  // ids already added below, so no banner (or OTP copy) ever fired.
  const previouslyKnown = new Set(knownIDs);
  if (getAppPrefs().desktopNotificationsEnabled) {
    void notifyNewMail(input, nextKnown, previouslyKnown);
  }
  knownIDs.clear();
  for (const id of nextKnown) knownIDs.add(id);
}

/**
 * Delta version of ingestMailSnapshot. `conversations` and `messages` hold only what
 * changed, so known ids accumulate instead of being replaced.
 */
export function ingestMailDelta(input: {
  accountEmail: string | null;
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
}) {
  const changedKnown = collectIdentities(input.messages);
  if (accountChanged(input.accountEmail) || !primed) {
    primed = true;
    knownIDs.clear();
    for (const id of changedKnown) knownIDs.add(id);
    return;
  }
  const previouslyKnown = new Set(knownIDs);
  if (getAppPrefs().desktopNotificationsEnabled) {
    void notifyNewMail(input, changedKnown, previouslyKnown);
  }
  for (const id of changedKnown) knownIDs.add(id);
}

async function copyOtpCode(code: string): Promise<boolean> {
  const api = desktopAPI();
  if (api?.copyOtp) {
    try {
      return (await api.copyOtp(code)) === true;
    } catch {
      return false;
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(code);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function notifyNewMail(
  input: {
    accountEmail: string | null;
    people: Record<string, Person>;
    conversations: Conversation[];
    messages: Record<string, Message[]>;
  },
  nextKnown: Set<string>,
  previouslyKnown: ReadonlySet<string>,
) {
  const policy = (await desktopAPI()?.notificationPolicy?.()) ?? null;
  const windowFocused = typeof document !== "undefined" && document.hasFocus();
  const showLocal = shouldShowLocalMailBanner(policy, windowFocused);
  const appleBanner = Boolean(policy?.remote) && !windowFocused && !policy?.focused;
  if (!showLocal && !appleBanner) return;
  if (showLocal && !(await desktopNotificationsAllowed())) return;
  const self = input.accountEmail?.toLowerCase() ?? "";
  const selfEmails = new Set(self ? [self] : []);
  let posted = 0;
  for (const conversation of input.conversations) {
    if (posted >= MAX_BANNERS) break;
    if (conversation.mailbox === "drafts" || conversation.mailbox === "trash" || conversation.mailbox === "spam") {
      continue;
    }
    if (!conversation.unread) continue;
    if (isThreadMuted(conversation.id)) continue;
    const prefs = getAppPrefs();
    if (skipsHiddenCategory(conversation, parkedInboxTabs(prefs))) continue;
    const folded = foldedInboxTabs(prefs);
    const inUnifiedInbox =
      inboxHoldsConversation(conversation, folded) && (conversation.inboxTab || "primary") !== "primary";
    if (!inUnifiedInbox && getAppPrefs().inboxSortMode === "z8l") {
      const bucket = z8lBucketFor(conversation, input.messages[conversation.id] ?? []);
      if (bucket !== "imbox" && !shouldBannerImportant(conversation)) continue;
    }
    const messages = input.messages[conversation.id] ?? [];
    const fresh = messages.filter((message) => {
      const id = messageIdentity(message);
      return (
        nextKnown.has(id) &&
        !previouslyKnown.has(id) &&
        message.from.toLowerCase() !== self &&
        !isSenderMuted(message.from)
      );
    });
    const latest = fresh.reduce<Message | null>((best, message) => {
      if (!best) return message;
      return message.sentAt > best.sentAt ? message : best;
    }, null);
    if (!latest) continue;
    const sender = personFor(latest.from, input.people);
    const esign = parseEsignNotice({
      from: latest.from,
      fromName: latest.fromName,
      subject: conversation.subject,
      body: latest.body,
      html: latest.rawHtmlBody || latest.htmlBody,
    });
    const extra = fresh.length - 1;
    const code = esign ? null : otpCodeInNotice(conversation.subject, latest.body);
    const copied = code ? await copyOtpCode(code) : false;
    let body = copied && code ? otpCopiedBody(code) : esign ? esignListLine(esign) : previewFor(latest);
    if (!copied) {
      if (extra === 1) body = `${body}\n+1 more message`;
      else if (extra > 1) body = `${body}\n+${extra} more messages`;
    }
    if (!showLocal) continue;
    const docTitle = conversation.localTitle?.trim() ? null : esignDocumentTitle(conversation.subject);
    await showNativeNotification({
      title: esign ? esignSenderName(latest.fromName, latest.from) : bubbleName(latest, sender),
      subtitle: docTitle || conversationTitle(conversation, input.people, selfEmails),
      body,
      iconDataURL: personAvatarDataURL(sender),
      conversationID: conversation.id,
      gmailThreadID: conversation.gmailThreadID,
    });
    posted += 1;
  }
}

export async function showNativeNotification(payload: {
  title: string;
  subtitle?: string;
  body: string;
  iconDataURL?: string;
  conversationID?: string;
  gmailThreadID?: string;
}): Promise<NotificationShowResult> {
  const api = desktopAPI();
  if (api?.showNotification) {
    try {
      const result = await api.showNotification(payload);
      if (result && typeof result === "object" && "ok" in result) return result;
      return { ok: true };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, reason: "failed", detail };
    }
  }
  const permission = await requestDesktopNotifications();
  if (permission !== "granted") {
    return {
      ok: false,
      reason: "denied",
      detail:
        permission === "denied"
          ? "Notifications are blocked in this browser. Allow them in site settings, then try again."
          : "Notification permission was not granted.",
    };
  }
  try {
    new Notification(payload.title, { body: payload.body, icon: payload.iconDataURL });
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "failed",
      detail: "The browser could not display a notification.",
    };
  }
}

export async function sendTestNotification(): Promise<{
  permission: NotificationPermission;
  error?: string;
}> {
  const result = await showNativeNotification({
    title: "z8l",
    body: "Notifications are working.",
  });
  if (result.ok) return { permission: "granted" };
  return {
    permission: "denied",
    error: result.detail ?? "Could not show a test notification.",
  };
}
