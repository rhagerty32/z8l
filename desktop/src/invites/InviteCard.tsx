import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  Check,
  CircleHelp,
  Clock,
  ExternalLink,
  Link2,
  Lock,
  MapPin,
  Repeat,
  Users,
  Video,
  X,
} from "lucide-react";
import { desktopAPI } from "../desktopApi";
import type { ConversationInvite, InviteRsvp, MessageInvite } from "../types";
import { grantInviteCalendar, invitePreviewDay, noteInviteConflict, useInviteAccess, type InviteDayFixture } from "./inviteAccess";
import {
  blockTime,
  calendarDayUrl,
  cardWhen,
  dayHeading,
  emailDomain,
  freeAround,
  hourLabel,
  initials,
  JOIN_LABEL,
  joinDisplay,
  mapsUrl,
  placeBlocks,
  PROVIDER_NAME,
  rruleSummary,
  timeRange,
  type GridBlock,
} from "./inviteFormat";
import { markIsWordmark, ProviderMark } from "./ProviderMark";

const HOUR = 3_600_000;
const HOUR_PX = 56;

/** "11:30–1:30". The hour labels already show AM and PM. */
function chipClock(startMs: number, endMs: number): string {
  return blockTime(startMs, endMs).replace(/ ?[AP]M/g, "");
}

type DayState = { status: "idle" | "loading" | "ready" | "error"; view?: InviteDayFixture; error?: string };

const ANSWERS: { value: InviteRsvp; label: string }[] = [
  { value: "accepted", label: "Yes" },
  { value: "tentative", label: "Maybe" },
  { value: "declined", label: "No" },
];

function AnswerIcon({ value }: { value: InviteRsvp }) {
  if (value === "accepted") return <Check width={13} height={13} strokeWidth={2} aria-hidden />;
  if (value === "tentative") return <CircleHelp width={13} height={13} strokeWidth={1.8} aria-hidden />;
  return <X width={13} height={13} strokeWidth={2} aria-hidden />;
}

/**
 * The card a message with a calendar invite shows above its body: what, when, where, who, the
 * user's day around it (with conflicts side by side), Yes / Maybe / No through Google Calendar, and
 * Join. Without Calendar access it still shows the .ics read-only and one inline Grant access.
 */
export function InviteCard({
  invite,
  face,
  previous,
  accountEmail,
  selfEmails,
  now = Date.now(),
}: {
  invite: MessageInvite;
  /** The thread's resolved invite (latest copy, the user's answer from Calendar or z8l). */
  face?: ConversationInvite;
  /** The thread's earlier copy of this event, for an updated time struck through. */
  previous?: MessageInvite;
  accountEmail: string;
  selfEmails: readonly string[];
  now?: number;
}) {
  const access = useInviteAccess();
  const sameEvent = face?.uid === invite.uid && (face?.recurrenceId ?? "") === (invite.recurrenceId ?? "");
  const canceled = invite.method === "cancel" || invite.status === "cancelled" || (sameEvent && face?.state === "canceled");
  const reply = invite.method === "reply";
  const updated = !canceled && !reply && invite.sequence > 0 && Boolean(previous) && previous!.startMs !== invite.startMs;
  const past = invite.endMs < now;
  const self = useMemo(() => new Set(selfEmails.map((e) => e.toLowerCase())), [selfEmails]);
  const organizerIsSelf = Boolean(invite.organizer && self.has(invite.organizer.toLowerCase()));
  const knownAnswer: InviteRsvp | undefined =
    (sameEvent ? face?.rsvp : undefined) ??
    (invite.selfPartstat && invite.selfPartstat !== "needsAction" && !(invite.sequence > 0 && updated) ? invite.selfPartstat : undefined);
  const [answer, setAnswer] = useState<InviteRsvp | undefined>(knownAnswer);
  const [sending, setSending] = useState<InviteRsvp | null>(null);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  useEffect(() => setAnswer(knownAnswer), [knownAnswer]);

  const [day, setDay] = useState<DayState>({ status: "idle" });
  const wantsDay = !canceled && !reply && !invite.allDay && access.access !== "none";
  useEffect(() => {
    const fixture = invitePreviewDay(invite.uid);
    if (fixture) {
      setDay({ status: "ready", view: fixture });
      return;
    }
    if (!wantsDay) {
      setDay({ status: "idle" });
      return;
    }
    const api = desktopAPI();
    if (!api?.inviteDay) return;
    let live = true;
    setDay({ status: "loading" });
    api
      .inviteDay({ uid: invite.uid, startMs: invite.startMs, endMs: invite.endMs })
      .then((result) => {
        if (!live) return;
        if (result.view) setDay({ status: "ready", view: result.view });
        else setDay({ status: "error", error: result.error });
      })
      .catch((error: unknown) => live && setDay({ status: "error", error: error instanceof Error ? error.message : String(error) }));
    return () => {
      live = false;
    };
  }, [invite.uid, invite.startMs, invite.endMs, wantsDay]);

  const blocks: GridBlock[] = useMemo(() => {
    const list = day.view?.blocks ?? [];
    if (!day.view) return [];
    const hasSelf = list.some((b) => b.self);
    return hasSelf ? list : [...list, { id: "this-invite", title: "This invite", startMs: invite.startMs, endMs: invite.endMs, self: true }];
  }, [day.view, invite.startMs, invite.endMs]);
  const conflicts = blocks.filter((b) => b.conflict && !b.self);
  const showConflict = conflicts.length > 0 && answer !== "declined" && !past;
  const conflictCount = conflicts.length;
  useEffect(() => {
    if (day.status === "ready") noteInviteConflict(invite.uid, conflictCount > 0);
  }, [day.status, invite.uid, conflictCount]);

  const status = canceled
    ? { kind: "canceled", label: "Canceled" }
    : reply
      ? invite.replyPartstat === "declined"
        ? { kind: "declined", label: "Declined" }
        : invite.replyPartstat === "tentative"
          ? { kind: "maybe", label: "Maybe" }
          : invite.replyPartstat === "accepted"
            ? { kind: "going", label: "Accepted" }
            : { kind: "replied", label: "Reply" }
      : past
        ? { kind: "past", label: "Ended" }
        : answer === "accepted"
          ? { kind: "going", label: "Going" }
          : answer === "tentative"
            ? { kind: "maybe", label: "Maybe" }
            : answer === "declined"
              ? { kind: "declined", label: "Not going" }
              : showConflict
                ? { kind: "conflict", label: "Conflict" }
                : updated
                  ? { kind: "updated", label: "Updated" }
                  : { kind: "waiting", label: "Awaiting reply" };

  const when = cardWhen(invite);
  const before = updated && previous ? cardWhen(previous) : null;
  const repeat = rruleSummary(invite.rrule);
  const organizer = invite.organizerName || invite.organizer || "";
  const guests = invite.guests;
  const canAnswer = !canceled && !reply && !organizerIsSelf && !past;

  async function answerWith(value: InviteRsvp) {
    if (sending) return;
    setRsvpError(null);
    const api = desktopAPI();
    if (!api?.inviteRsvp) {
      setRsvpError("RSVP needs the desktop app.");
      return;
    }
    if (access.access !== "events" && !(await grantInviteCalendar())) return;
    setSending(value);
    try {
      const request = { uid: invite.uid, recurrenceId: invite.recurrenceId ?? "", startMs: invite.startMs, response: value };
      let result = await api.inviteRsvp(request);
      if (!result.ok && result.needsGrant && (await grantInviteCalendar())) result = await api.inviteRsvp(request);
      if (result.ok) setAnswer(value);
      else setRsvpError(result.error ?? "Calendar did not take the reply.");
    } catch (error) {
      setRsvpError(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(null);
    }
  }

  const joinHref = invite.joinUrl ?? (invite.provider === "inPerson" && invite.location ? mapsUrl(invite.location) : undefined);
  const calendarHref = calendarDayUrl(invite.startMs, invite.allDay ? "UTC" : undefined);

  return (
    <section className={`inv-card is-${invite.provider}${canceled ? " is-canceled" : ""}`} aria-label={`Meeting invitation: ${invite.title}`}>
      <header className="inv-card-head">
        <ProviderMark provider={invite.provider} size={15} />
        {!markIsWordmark(invite.provider) && <span className="inv-card-provider">{PROVIDER_NAME[invite.provider]}</span>}
        <span className="inv-card-kind">{reply ? "Invitation reply" : "Meeting invitation"}</span>
        <span className={`inv-status is-${status.kind}`}>
          {status.kind === "conflict" && <AlertTriangle width={12} height={12} strokeWidth={2} aria-hidden />}
          {status.kind === "going" && <Check width={12} height={12} strokeWidth={2} aria-hidden />}
          {status.kind === "declined" && <X width={12} height={12} strokeWidth={2} aria-hidden />}
          {(status.kind === "waiting" || status.kind === "past") && <span className="inv-status-dot" aria-hidden />}
          {status.kind === "canceled" && <CalendarDays width={12} height={12} strokeWidth={2} aria-hidden />}
          {status.label}
        </span>
      </header>

      <div className="inv-card-body">
        <h3 className="inv-card-title">{invite.title}</h3>
        <div className="inv-line">
          <Clock className="inv-line-icon" aria-hidden />
          {before ? (
            <span className="inv-when">
              <s className="inv-when-old">{before.text}</s> <span className="inv-when-new">{when.text.split(" · ").pop()}</span>
            </span>
          ) : (
            <span className="inv-when">{when.text}</span>
          )}
          {when.zone && <span className="inv-muted">{when.zone}</span>}
        </div>
        {repeat && (
          <div className="inv-line">
            <Repeat className="inv-line-icon" aria-hidden />
            <span>{repeat}</span>
          </div>
        )}
        {invite.joinUrl && (
          <div className="inv-line">
            <Link2 className="inv-line-icon" aria-hidden />
            <span className="inv-ellipsis">{joinDisplay(invite.joinUrl)}</span>
          </div>
        )}
        {invite.location && !invite.joinUrl && (
          <div className="inv-line">
            <MapPin className="inv-line-icon" aria-hidden />
            <span className="inv-ellipsis">{invite.location}</span>
          </div>
        )}
        {reply && invite.replyFrom && (
          <div className="inv-line">
            <Users className="inv-line-icon" aria-hidden />
            <span>
              {invite.replyFrom} {invite.replyPartstat === "accepted" ? "accepted" : invite.replyPartstat === "declined" ? "declined" : invite.replyPartstat === "tentative" ? "said maybe" : "replied"}
            </span>
          </div>
        )}
        {organizer && (
          <div className="inv-line">
            <span className="inv-avatar" aria-hidden>
              {initials(organizer)}
            </span>
            <span className="inv-strong">{organizerIsSelf ? "You" : organizer}</span>
            <span className="inv-muted">organizer{emailDomain(invite.organizer) ? ` · ${emailDomain(invite.organizer)}` : ""}</span>
          </div>
        )}
        {guests && guests.total > 0 && (
          <div className="inv-line">
            <Users className="inv-line-icon" aria-hidden />
            <span>
              {guests.total} guest{guests.total === 1 ? "" : "s"}
            </span>
            {guests.yes > 0 && (
              <span className="inv-yes">
                <Check width={12} height={12} strokeWidth={2} aria-hidden /> {guests.yes}
              </span>
            )}
            {guests.maybe + guests.pending > 0 && (
              <span className="inv-muted inv-pending">
                {guests.yes > 0 && "· "}
                <CircleHelp width={12} height={12} strokeWidth={1.8} aria-hidden /> {guests.maybe + guests.pending}
              </span>
            )}
          </div>
        )}

        {canceled ? (
          <div className="inv-note">
            <CalendarDays className="inv-line-icon" aria-hidden />
            <span>
              {organizer && !organizerIsSelf ? `${organizer} canceled this event.` : "This event was canceled."} It may still be on your Google Calendar until you remove it.
            </span>
          </div>
        ) : reply ? null : access.access === "none" && !invitePreviewDay(invite.uid) ? (
          <div className="inv-connect">
            <span className="inv-connect-icon" aria-hidden>
              <CalendarDays width={16} height={16} strokeWidth={1.8} />
            </span>
            <div className="inv-connect-copy">
              <div className="inv-strong">Connect Google Calendar to RSVP and check conflicts</div>
              <div className="inv-muted">Adds calendar.events to {accountEmail || "your Google account"}. Gmail access stays as it is.</div>
              {access.error && <div className="inv-error">{access.error}</div>}
            </div>
            <button type="button" className="inv-grant" onClick={() => void grantInviteCalendar()} disabled={access.pending}>
              <CalendarPlus width={14} height={14} strokeWidth={1.8} aria-hidden />
              {access.pending ? "Waiting…" : "Grant access"}
            </button>
          </div>
        ) : invite.allDay ? null : (
          <DayGrid invite={invite} day={day} blocks={blocks} conflicts={showConflict ? conflicts : []} going={answer === "accepted"} />
        )}
      </div>

      <footer className="inv-card-foot">
        {canceled || reply ? (
          <span className="inv-muted inv-foot-note">{canceled ? "Replies are closed" : "No reply needed"}</span>
        ) : organizerIsSelf ? (
          <span className="inv-muted inv-foot-note">You organized this event</span>
        ) : past ? (
          <span className="inv-muted inv-foot-note">This event has ended</span>
        ) : access.access === "none" && !invitePreviewDay(invite.uid) ? (
          <span className="inv-muted inv-foot-note">
            <Lock width={13} height={13} strokeWidth={1.8} aria-hidden /> Yes, Maybe and No need Calendar access
          </span>
        ) : (
          <div className="inv-rsvp">
            <span className="inv-rsvp-label">{updated ? "Still going?" : "Going?"}</span>
            <div className="inv-seg" role="group" aria-label="RSVP">
              {ANSWERS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`inv-seg-btn is-${option.value}${answer === option.value ? " is-on" : ""}`}
                  aria-pressed={answer === option.value}
                  disabled={!canAnswer || Boolean(sending)}
                  onClick={() => void answerWith(option.value)}
                >
                  <AnswerIcon value={option.value} />
                  {sending === option.value ? "…" : option.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <span className="inv-foot-spacer" />
        {!canceled && access.access !== "none" && (
          <a className="inv-link" title="Open in Google Calendar" href={calendarHref} target="_blank" rel="noreferrer noopener">
            <ExternalLink width={13} height={13} strokeWidth={1.8} aria-hidden /> <span className="inv-link-text">Open in Calendar</span>
          </a>
        )}
        {canceled && (
          <a className="inv-link" title="Open in Google Calendar" href={calendarHref} target="_blank" rel="noreferrer noopener">
            <ExternalLink width={13} height={13} strokeWidth={1.8} aria-hidden /> <span className="inv-link-text">Open in Calendar</span>
          </a>
        )}
        {!canceled && !past && joinHref && (
          <a className={`inv-join is-${invite.provider}`} href={joinHref} target="_blank" rel="noreferrer noopener">
            {invite.provider === "inPerson" ? <MapPin width={14} height={14} strokeWidth={1.8} aria-hidden /> : <Video width={14} height={14} strokeWidth={1.8} aria-hidden />}
            {JOIN_LABEL[invite.provider]}
          </a>
        )}
      </footer>
      {rsvpError && <div className="inv-error inv-card-error">{rsvpError}</div>}
    </section>
  );
}

function DayGrid({
  invite,
  day,
  blocks,
  conflicts,
  going,
}: {
  invite: MessageInvite;
  day: DayState;
  blocks: GridBlock[];
  conflicts: GridBlock[];
  going: boolean;
}) {
  const view = day.view;
  const placed = useMemo(() => (view ? placeBlocks(blocks.filter((b) => b.endMs > view.windowStartMs && b.startMs < view.windowEndMs)) : []), [blocks, view]);
  if (!view) {
    return (
      <div className="inv-day is-empty">
        <div className="inv-day-head">
          <span>{dayHeading(invite.startMs)}</span>
          <span className="inv-muted inv-day-source">
            <CalendarDays width={12} height={12} strokeWidth={1.8} aria-hidden /> Google Calendar
          </span>
        </div>
        <div className="inv-muted inv-day-status">{day.status === "error" ? (day.error ?? "Could not load your calendar.") : "Loading your calendar…"}</div>
      </div>
    );
  }
  const hours: number[] = [];
  for (let t = view.windowStartMs; t <= view.windowEndMs; t += HOUR) hours.push(t);
  const height = ((view.windowEndMs - view.windowStartMs) / HOUR) * HOUR_PX;
  const top = (ms: number) => ((Math.max(ms, view.windowStartMs) - view.windowStartMs) / HOUR) * HOUR_PX;
  const free = freeAround(blocks, invite, view);
  return (
    <div className="inv-day">
      <div className="inv-day-head">
        <span>{dayHeading(invite.startMs)}</span>
        <span className="inv-muted inv-day-source">
          <CalendarDays width={12} height={12} strokeWidth={1.8} aria-hidden /> Google Calendar
        </span>
      </div>
      <div className="inv-day-grid" style={{ height }}>
        {hours.map((t) => (
          <div key={t} className="inv-day-hour" style={{ top: top(t) }}>
            <span className="inv-day-hour-label">{hourLabel(t)}</span>
          </div>
        ))}
        <div className="inv-day-lane">
          {placed.map((block) => {
            const blockTop = top(block.startMs);
            const blockHeight = Math.max(24, top(Math.min(block.endMs, view.windowEndMs)) - blockTop - 6);
            const width = 100 / block.columns;
            const showTime = blockHeight >= 40;
            return (
              <div
                key={block.id}
                className={`inv-block${block.self ? " is-self" : ""}${block.self && going ? " is-going" : ""}${block.conflict && !block.self ? " is-conflict" : ""}`}
                style={{ top: blockTop + 3, height: blockHeight, left: `calc(${block.column * width}% + 4px)`, width: `calc(${width}% - 8px)` }}
                title={`${block.self ? "This invite" : block.title} ${blockTime(block.startMs, block.endMs)}`}
              >
                <span className="inv-block-title">{block.self ? "This invite" : block.title}</span>
                {showTime && <span className="inv-block-time">{chipClock(block.startMs, block.endMs)}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {conflicts.length > 0 ? (
        <div className="inv-day-foot is-conflict">
          <AlertTriangle width={13} height={13} strokeWidth={2} aria-hidden />
          Conflicts with {conflicts[0].title} · {timeRange(conflicts[0].startMs, conflicts[0].endMs)}
          {conflicts.length > 1 ? ` and ${conflicts.length - 1} more` : ""}
        </div>
      ) : (
        <div className="inv-day-foot">
          <Check width={13} height={13} strokeWidth={2} aria-hidden />
          No conflicts · free {timeRange(free.startMs, free.endMs)}
        </div>
      )}
    </div>
  );
}
