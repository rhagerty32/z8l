/**
 * The row chip for a thread with a calendar invite. Pure functions: the conversation face reads the
 * thread's own messages, and the sync worker then folds in what other threads and Google Calendar
 * know (a newer update or cancel for the same UID, the user's answer).
 */
import type { ConversationInvite, InviteRsvp, Message, MessageInvite } from "./types.js";

/** The newest message in a thread that carries an invite (not a hidden reaction or draft). */
export function latestInvite(messages: readonly Message[]): MessageInvite | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.invite && !message.isDraft) return message.invite;
  }
  return undefined;
}

/** Which copy of an event is newer: higher SEQUENCE, then later DTSTAMP. */
export function newerInvite(a: MessageInvite, b: MessageInvite): MessageInvite {
  if (b.sequence !== a.sequence) return b.sequence > a.sequence ? b : a;
  return (b.dtstampMs ?? 0) > (a.dtstampMs ?? 0) ? b : a;
}

function rsvpFromPartstat(invite: MessageInvite): InviteRsvp | undefined {
  const p = invite.selfPartstat;
  return p === "accepted" || p === "declined" || p === "tentative" ? p : undefined;
}

/** Chip state from one invite alone. */
export function inviteFaceOf(invite: MessageInvite): ConversationInvite {
  const state: ConversationInvite["state"] =
    invite.method === "cancel" || invite.status === "cancelled"
      ? "canceled"
      : invite.method === "reply"
        ? "reply"
        : invite.sequence > 0
          ? "updated"
          : "request";
  const face: ConversationInvite = {
    uid: invite.uid,
    title: invite.title,
    provider: invite.provider,
    startMs: invite.startMs,
    endMs: invite.endMs,
    state,
  };
  if (invite.allDay) face.allDay = true;
  if (invite.recurrenceId) face.recurrenceId = invite.recurrenceId;
  const rsvp = rsvpFromPartstat(invite);
  if (rsvp && state !== "reply") face.rsvp = rsvp;
  if (invite.replyFrom) face.replyFrom = invite.replyFrom;
  if (invite.replyPartstat) face.replyPartstat = invite.replyPartstat;
  return face;
}

/** Thread-only face: the newest invite in the thread, or undefined. */
export function conversationInviteFace(messages: readonly Message[]): ConversationInvite | undefined {
  const invite = latestInvite(messages);
  if (!invite) return undefined;
  const face = inviteFaceOf(invite);
  if (face.state === "updated") {
    const prev = earlierStart(messages, invite);
    if (prev !== undefined) face.prevStartMs = prev;
  }
  return face;
}

/** Start time of the newest older copy of `invite` in the thread, when the update moved it. */
function earlierStart(messages: readonly Message[], invite: MessageInvite): number | undefined {
  let seen = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const other = messages[i].invite;
    if (!other || messages[i].isDraft) continue;
    if (other === invite) {
      seen = true;
      continue;
    }
    if (!seen || other.uid !== invite.uid || other.method === "reply") continue;
    return other.startMs !== invite.startMs ? other.startMs : undefined;
  }
  return undefined;
}

/**
 * Fold in what the thread cannot know: `latest` is the newest copy of this UID across the mailbox
 * (a cancel in another thread cancels this row too, a newer update moves its time), and `rsvp` is
 * the user's answer from Google Calendar or an RSVP sent from z8l, which beats the stale PARTSTAT.
 */
export function resolveInviteFace(
  face: ConversationInvite,
  latest: MessageInvite | undefined,
  rsvp: InviteRsvp | undefined,
): ConversationInvite {
  let next = face;
  let latestRsvp: InviteRsvp | undefined;
  let latestNeedsAction = false;
  const sameOccurrence = (latest?.recurrenceId ?? "") === (face.recurrenceId ?? "");
  if (latest && latest.uid === face.uid && sameOccurrence && face.state !== "reply") {
    const resolved = inviteFaceOf(latest);
    if (resolved.state !== "reply") {
      // `latest` is the newest copy mailbox-wide (this thread's own copies included), so it decides
      // canceled-or-not. A cancel followed by a re-invite with a higher SEQUENCE is live again.
      const state: ConversationInvite["state"] =
        resolved.state === "canceled"
          ? "canceled"
          : resolved.state === "updated" || next.state === "updated" || next.state === "canceled"
            ? "updated"
            : next.state;
      next = {
        ...next,
        title: resolved.title,
        startMs: resolved.startMs,
        endMs: resolved.endMs,
        provider: resolved.provider,
        state,
      };
      latestRsvp = resolved.rsvp;
      latestNeedsAction = latest.selfPartstat === "needsAction";
      if (resolved.allDay) next.allDay = true;
      if (resolved.startMs !== face.startMs && next.state === "updated") next.prevStartMs = face.startMs;
    }
  }
  if (rsvp && next.state !== "reply") next = { ...next, rsvp };
  else if (next.state !== "reply" && latestRsvp) next = { ...next, rsvp: latestRsvp };
  else if (next.state !== "reply" && latestNeedsAction && next.rsvp) {
    // Calendar/the newest copy explicitly says "needs action" and no stored answer overrides it:
    // a previously folded answer must not linger on the row.
    const { rsvp: _drop, ...rest } = next;
    next = rest;
  }
  return sameInviteFace(face, next) ? face : next;
}

export function sameInviteFace(a: ConversationInvite | undefined, b: ConversationInvite | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.uid === b.uid &&
    a.title === b.title &&
    a.provider === b.provider &&
    a.startMs === b.startMs &&
    a.endMs === b.endMs &&
    Boolean(a.allDay) === Boolean(b.allDay) &&
    a.state === b.state &&
    a.prevStartMs === b.prevStartMs &&
    a.rsvp === b.rsvp &&
    a.replyFrom === b.replyFrom &&
    a.replyPartstat === b.replyPartstat &&
    (a.recurrenceId ?? "") === (b.recurrenceId ?? "")
  );
}
