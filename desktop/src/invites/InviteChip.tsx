import { AlertTriangle, CalendarClock, Check, CircleHelp, History, X } from "lucide-react";
import type { ConversationInvite } from "../types";
import { chipLabel, chipWhen, invitePill, PROVIDER_NAME, rowWhen, shortWhen, type CalendarAccessLevel, type InvitePill } from "./inviteFormat";
import { ProviderMark } from "./ProviderMark";
import { useInviteAccess, useInviteConflict } from "./inviteAccess";

/**
 * Thread-row pieces for an invite (Figma "Invite/List Row"): the time line that replaces the preview
 * (provider mark + "Thu, Dec 10 · 2:00 PM"), and the status pill that sits where the counts go.
 * Rows keep their fixed height: these only fill slots the row already has.
 */
export function InviteWhen({
  invite,
  pill,
  wide = false,
  label,
}: {
  invite: ConversationInvite;
  pill: InvitePill;
  wide?: boolean;
  label: string;
}) {
  const canceled = pill.kind === "canceled";
  const when = rowWhen(invite, wide);
  const where = wide && invite.provider !== "inPerson" && invite.provider !== "other" ? PROVIDER_NAME[invite.provider] : null;
  return (
    <span className={`inv-rw is-${invite.provider}${canceled ? " is-canceled" : ""}`} title={label} aria-label={label} role="img">
      <ProviderMark provider={invite.provider} size={14} />
      <span className="inv-rw-text inv-rw-short">{shortWhen(invite)}</span>
      <span className="inv-rw-text inv-rw-full">
        {when.lead}
        {when.old ? (
          <>
            <s className="inv-rw-old">{when.old}</s>
            <span className="inv-rw-arrow" aria-hidden>
              →
            </span>
            <span className="inv-rw-new">{when.time}</span>
          </>
        ) : (
          when.time
        )}
      </span>
      {where ? (
        <>
          <span className="inv-rw-dot">·</span>
          <span className="inv-rw-where">{where}</span>
        </>
      ) : null}
    </span>
  );
}

const PILL_ICON: Partial<Record<InvitePill["kind"], typeof Check>> = {
  rsvp: CalendarClock,
  conflict: AlertTriangle,
  going: Check,
  replied: Check,
  maybe: CircleHelp,
  declined: X,
  updated: History,
  canceled: X,
};

export function InviteStatusPill({ invite, pill }: { invite: ConversationInvite; pill: InvitePill }) {
  if (!pill.label) return null;
  const Icon = PILL_ICON[pill.kind];
  return (
    <span className={`inv-pill is-${pill.kind} is-${invite.provider}`} title={pill.label} aria-label={pill.label} role="img">
      {Icon ? <Icon width={11} height={11} strokeWidth={2} aria-hidden /> : null}
      <span className="inv-pill-label" aria-hidden="true">
        <span>{pill.label}</span>
      </span>
    </span>
  );
}

/** Live pieces: follow Calendar access and known conflicts, so memoized rows need no extra props. */
export function LiveInviteChip({ invite, part, wide = false }: { invite: ConversationInvite; part: "when" | "pill"; wide?: boolean }) {
  const { access } = useInviteAccess();
  const conflict = useInviteConflict(invite.uid);
  const pill = invitePill(invite, access, Date.now(), conflict);
  if (part === "pill") return <InviteStatusPill invite={invite} pill={pill} />;
  return <InviteWhen invite={invite} pill={pill} wide={wide} label={chipLabel(invite, pill, chipWhen(invite))} />;
}

/** Static variant for tests and previews that pass access in. */
export function InviteChip({
  invite,
  access,
  now,
  conflict = false,
  wide = false,
}: {
  invite: ConversationInvite;
  access: CalendarAccessLevel;
  now: number;
  conflict?: boolean;
  wide?: boolean;
}) {
  const pill = invitePill(invite, access, now, conflict);
  return (
    <>
      <InviteWhen invite={invite} pill={pill} wide={wide} label={chipLabel(invite, pill, chipWhen(invite))} />
      <InviteStatusPill invite={invite} pill={pill} />
    </>
  );
}
