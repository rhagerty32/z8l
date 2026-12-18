import type { Message } from "./types";
import { isOwnMessage, replyToTarget } from "./person";
import { isHubSpotLoggingBccEmail } from "./hubspotBccEmail";

export { isHubSpotLoggingBccEmail } from "./hubspotBccEmail";

/** A mailbox that does not accept mail, such as no-reply@ or notifications-noreply@. */
export function isNoReplyAddress(email: string): boolean {
  const local = email.trim().toLowerCase().split("@")[0] ?? "";
  if (!local) return false;
  return local.includes("noreply") || local.includes("no-reply") || local.includes("no_reply") || local.includes("donotreply") || local.includes("do-not-reply");
}

/** True when every reply address is a no-reply mailbox. An empty list stays editable. */
export function replyTargetsAreNoReply(addressing: { to: string[]; cc: string[] }): boolean {
  const targets = uniqueMailList([...addressing.to, ...addressing.cc]);
  return targets.length > 0 && targets.every(isNoReplyAddress);
}

export function uniqueMailList(emails: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of emails) {
    const key = raw.trim().toLowerCase();
    if (!key.includes("@") || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** Thread participants that may appear in To/Cc — never logging BCC addresses. */
export function visibleThreadParticipants(emails: string[], selfEmail?: string): string[] {
  const self = selfEmail?.toLowerCase();
  return uniqueMailList(
    emails.filter((email) => {
      const key = email.toLowerCase();
      if (self && key === self) return false;
      if (isHubSpotLoggingBccEmail(key)) return false;
      return true;
    }),
  );
}

function headerToCc(message: Pick<Message, "toEmails" | "ccEmails" | "recipientEmails">): {
  to: string[];
  cc: string[];
} {
  const to = uniqueMailList(message.toEmails?.length ? message.toEmails : message.recipientEmails);
  const cc = uniqueMailList(message.ccEmails ?? []);
  return { to, cc };
}

export function replyFromMessage(
  message: Pick<Message, "from" | "fromSelf" | "replyTo" | "toEmails" | "ccEmails" | "recipientEmails">,
  selfEmail: string | undefined,
): { to: string[]; cc: string[] } {
  const self = selfEmail?.toLowerCase();
  const selfEmails = new Set(self ? [self] : []);
  const isSelfAddr = (email: string) => self !== undefined && email.toLowerCase() === self;
  const target = replyToTarget(message, selfEmails);
  const from = message.from.trim().toLowerCase();
  const mine = Boolean(self && isOwnMessage(message, selfEmails));
  const { to: msgTo } = headerToCc(message);
  const others = uniqueMailList(
    [message.from, ...message.recipientEmails].filter((email) => email.includes("@") && !isSelfAddr(email)),
  ).filter((email) => !isHubSpotLoggingBccEmail(email));

  let to: string[];
  if (target) {
    to = [target];
  } else if (!mine && from.includes("@") && !isSelfAddr(from)) {
    to = [from];
  } else if (others.length) {
    to = [others[0]];
  } else {
    to = visibleThreadParticipants(msgTo, self);
  }
  return { to, cc: [] };
}

export function replyAllFromMessage(
  message: Pick<Message, "from" | "fromSelf" | "replyTo" | "toEmails" | "ccEmails" | "recipientEmails">,
  selfEmail: string | undefined,
): { to: string[]; cc: string[] } {
  const self = selfEmail?.toLowerCase();
  const selfEmails = new Set(self ? [self] : []);
  const isSelfAddr = (email: string) => self !== undefined && email.toLowerCase() === self;
  const target = replyToTarget(message, selfEmails);
  const from = message.from.trim().toLowerCase();
  const mine = Boolean(self && isOwnMessage(message, selfEmails));
  const { to: msgTo, cc: msgCc } = headerToCc(message);
  const toHdr = msgTo.filter((email) => !isSelfAddr(email) && !isHubSpotLoggingBccEmail(email));
  const ccHdr = msgCc.filter((email) => !isSelfAddr(email) && !isHubSpotLoggingBccEmail(email));

  if (mine) {
    return { to: toHdr, cc: ccHdr };
  }

  const primary = target ?? (from.includes("@") && !isSelfAddr(from) ? from : toHdr[0] ?? ccHdr[0] ?? "");
  if (!primary) {
    return { to: toHdr, cc: ccHdr };
  }

  const ccSet = new Set<string>();
  for (const email of [...toHdr, ...ccHdr]) {
    if (email === primary) continue;
    ccSet.add(email);
  }
  return { to: [primary], cc: [...ccSet] };
}

export function anchorMessageForReply(
  messages: Pick<Message, "from" | "fromSelf" | "replyTo" | "toEmails" | "ccEmails" | "recipientEmails" | "isDraft" | "sentAt">[],
  selfEmail: string | undefined,
): Pick<Message, "from" | "fromSelf" | "replyTo" | "toEmails" | "ccEmails" | "recipientEmails"> | null {
  const self = selfEmail?.toLowerCase();
  const visible = messages.filter((message) => !message.isDraft);
  const lastOther = [...visible]
    .reverse()
    .find((message) => self === undefined || message.from.toLowerCase() !== self);
  return lastOther ?? visible.at(-1) ?? null;
}

export function recipientsForSend(opts: {
  participantEmails: string[];
  selfEmail: string | undefined;
  replyToEmails?: string[];
  replyCcEmails?: string[];
  replyMode?: "reply" | "replyAll";
  anchorMessage?: Pick<Message, "from" | "fromSelf" | "replyTo" | "toEmails" | "ccEmails" | "recipientEmails"> | null;
}): { to: string[]; cc: string[] } {
  if (opts.replyToEmails !== undefined) {
    return {
      to: uniqueMailList(opts.replyToEmails),
      cc: uniqueMailList(opts.replyCcEmails ?? []),
    };
  }
  const anchor = opts.anchorMessage;
  if (anchor) {
    return opts.replyMode === "reply" ? replyFromMessage(anchor, opts.selfEmail) : replyAllFromMessage(anchor, opts.selfEmail);
  }
  const room = visibleThreadParticipants(opts.participantEmails, opts.selfEmail);
  if (opts.replyMode === "reply") {
    return room.length ? { to: [room[0]], cc: [] } : { to: [], cc: [] };
  }
  if (room.length <= 1) return { to: room, cc: [] };
  return { to: [room[0]], cc: room.slice(1) };
}