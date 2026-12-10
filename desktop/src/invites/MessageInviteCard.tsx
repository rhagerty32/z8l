import { CalendarClock, FileText } from "lucide-react";
import { useMemo } from "react";
import { selfEmailSet } from "../person";
import { useAppPick, useAppSelector } from "../store";
import type { Message, MessageInvite } from "../types";
import { hiddenCalendarFiles } from "./inviteAttachments";
import { InviteCard } from "./InviteCard";

/** The thread's earlier copy of the same event, when this message moved it to a new time. */
export function previousInvite(message: Message, threadMessages: readonly Message[]): MessageInvite | undefined {
  const invite = message.invite;
  if (!invite || invite.sequence <= 0) return undefined;
  let best: MessageInvite | undefined;
  for (const other of threadMessages) {
    const prior = other.invite;
    if (other.id === message.id || !prior || prior.uid !== invite.uid || prior.method === "reply") continue;
    if ((prior.recurrenceId ?? "") !== (invite.recurrenceId ?? "")) continue;
    if (prior.sequence >= invite.sequence) continue;
    if (!best || prior.sequence > best.sequence) best = prior;
  }
  return best;
}

/** True when a later message in the thread carries a newer copy of the same event. */
export function supersededInvite(message: Message, threadMessages: readonly Message[]): boolean {
  const invite = message.invite;
  if (!invite || invite.method === "reply") return false;
  return threadMessages.some((other) => {
    const next = other.invite;
    if (other.id === message.id || !next || next.uid !== invite.uid || next.method === "reply") return false;
    if ((next.recurrenceId ?? "") !== (invite.recurrenceId ?? "")) return false;
    if (next.sequence !== invite.sequence) return next.sequence > invite.sequence;
    return Date.parse(other.sentAt) > Date.parse(message.sentAt);
  });
}

/** A message's invite card, wired to the account and the thread's resolved invite (RSVP state). */
export function MessageInviteCard({ message, threadMessages }: { message: Message; threadMessages: readonly Message[] }) {
  const { account, google } = useAppPick(["account", "google"]);
  const face = useAppSelector((s) => s.conversations.find((c) => c.id === message.conversationID)?.invite);
  const selfEmails = useMemo(() => [...selfEmailSet(account, google?.email)], [account, google?.email]);
  const previous = useMemo(() => previousInvite(message, threadMessages), [message, threadMessages]);
  const superseded = useMemo(() => supersededInvite(message, threadMessages), [message, threadMessages]);
  if (!message.invite) return null;
  if (superseded) {
    // One card per event: older copies point at the newest one instead of repeating it.
    return (
      <div className="inv-superseded">
        <CalendarClock width={12} height={12} strokeWidth={1.8} aria-hidden />
        Earlier version of “{message.invite.title}”. The current invite is further down.
      </div>
    );
  }
  return (
    <InviteCard
      invite={message.invite}
      face={face}
      previous={previous}
      accountEmail={google?.email ?? account?.email ?? ""}
      selfEmails={selfEmails}
    />
  );
}

/** "invite.ics is shown as the card above, so it is hidden from attachments". */
export function HiddenInviteFileNote({ message }: { message: Message }) {
  const hidden = hiddenCalendarFiles(message);
  if (hidden.length === 0) return null;
  const name = hidden.length === 1 ? hidden[0].filename || "invite.ics" : `${hidden.length} calendar files`;
  return (
    <div className="inv-hidden-note">
      <FileText width={12} height={12} strokeWidth={1.8} aria-hidden />
      {name} {hidden.length === 1 ? "is" : "are"} shown as the card above, so {hidden.length === 1 ? "it is" : "they are"} hidden from attachments
    </div>
  );
}

/**
 * Stand-in while the invite on this message is still being read (an eager scan is in flight). It
 * holds the space the card will take, so the vendor's raw template never flashes and nothing jumps
 * when the parsed card lands. The reader falls back to the plain email if the scan takes too long.
 */
export function PendingInviteCard() {
  return (
    <div className="inv-card inv-card-pending" role="status" aria-live="polite" aria-busy="true">
      <div className="inv-card-head">
        <CalendarClock width={12} height={12} strokeWidth={1.8} aria-hidden />
        <span className="inv-card-provider">Reading invite…</span>
      </div>
      <div className="inv-pending-body" aria-hidden>
        <span className="inv-pending-line is-wide" />
        <span className="inv-pending-line" />
        <span className="inv-pending-line is-short" />
      </div>
    </div>
  );
}
