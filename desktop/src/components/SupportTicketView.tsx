import { Annoyed, Check, ChevronRight, Clock, Frown, Laugh, LifeBuoy, Meh, Smile, ThumbsDown, ThumbsUp } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { initialsFrom } from "../person";
import type { SupportEntry, SupportSurveyOption, SupportTicket } from "../supportTicket";
import { HighlightedText, useSearchTerms } from "./HighlightedText";
import { Avatar } from "./Avatar";
import type { Person } from "../types";

function dayLabel(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function stampLabel(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${dayLabel(iso)}, ${time}`;
}

function relativeLabel(iso?: string): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return mins + "m ago";
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours + "h ago";
  const days = Math.round(hours / 24);
  if (days < 30) return days + "d ago";
  return dayLabel(iso);
}

/** Relative value with the exact stamp on hover. Native `title` tooltips
 *  don't reliably show in this Electron build, so render a portal pill
 *  (same pattern as Settings' SentInfoTip): fixed, above everything,
 *  never clipped by the sticky card or thread scroller. */
function PropValue({ value, exact }: { value: string; exact?: string }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const open = rect !== null;
  useEffect(() => {
    if (!open) return;
    const close = () => setRect(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);
  if (!exact) return <>{value}</>;
  const show = () => setRect(ref.current?.getBoundingClientRect() ?? null);
  const hide = () => setRect(null);
  return (
    <span
      ref={ref}
      tabIndex={0}
      aria-label={`${value} (${exact})`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      style={{ cursor: "default", outline: "none" }}
    >
      {value}
      {rect
        ? createPortal(
            <span
              role="tooltip"
              style={{
                position: "fixed",
                zIndex: 200,
                left: Math.min(Math.max(8, rect.left + rect.width / 2 - 70), window.innerWidth - 148),
                top: rect.top < 64 ? rect.bottom + 8 : rect.top - 8,
                transform: rect.top < 64 ? undefined : "translateY(-100%)",
                padding: "5px 10px",
                borderRadius: 8,
                background: "var(--text)",
                color: "var(--bg)",
                fontSize: 12,
                fontWeight: 550,
                whiteSpace: "nowrap",
                pointerEvents: "none",
                boxShadow: "0 8px 24px rgb(0 0 0 / 0.22)",
              }}
            >
              {exact}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

const FACE_BY_SCORE = [null, Annoyed, Frown, Meh, Smile, Laugh] as const;

function SurveyFace({ option, count }: { option: SupportSurveyOption; count: number }) {
  const Face =
    count <= 2
      ? option.score != null && option.score >= 2
        ? ThumbsUp
        : ThumbsDown
      : (FACE_BY_SCORE[option.score ?? 0] ?? Smile);
  const good = option.score != null && option.score >= (count <= 2 ? 2 : 4);
  return (
    <a
      className={good ? "support-face is-good" : "support-face"}
      href={option.href}
      target="_blank"
      rel="noreferrer"
      title={option.label}
      aria-label={option.label}
      onClick={(event) => event.stopPropagation()}
    >
      <Face size={22} strokeWidth={1.8} aria-hidden />
    </a>
  );
}

function Entry({ entry, company, selfName, selfPerson }: { entry: SupportEntry; company: string; selfName?: string; selfPerson?: Person }) {
  const terms = useSearchTerms();
  if (entry.role === "system") {
    return (
      <div className="support-entry is-system">
        <span className="support-avatar is-system" aria-hidden>
          {entry.body === "On hold" ? <Clock size={13} strokeWidth={2.2} /> : <Check size={13} strokeWidth={2.4} />}
        </span>
        <p className="support-sysline">
          <strong>{entry.body}</strong>
          {entry.at ? <span> · {stampLabel(entry.at)}</span> : null}
        </p>
      </div>
    );
  }
  const role = entry.role === "agent" && entry.author !== company ? ` · ${company}` : "";
  return (
    <div className="support-entry">
      {entry.role === "you" && selfPerson ? (
        <span className="support-avatar is-you has-photo" aria-hidden>
          <Avatar person={selfPerson} size={28} title="" />
        </span>
      ) : (
        <span className={entry.role === "you" ? "support-avatar is-you" : "support-avatar is-agent"} aria-hidden>
          {entry.role === "you" ? (selfName?.trim().charAt(0).toUpperCase() || "Y") : initialsFrom(entry.author)}
        </span>
      )}
      <div className="support-entry-main">
        <p className="support-who">
          <strong>
            <HighlightedText text={entry.author} terms={terms} />
            {role ? <span className="support-role">{role}</span> : null}
          </strong>
          {entry.at ? <time dateTime={entry.at}>{stampLabel(entry.at)}</time> : null}
        </p>
        {entry.body.split(/\n{2,}/).map((para, index) => (
          <p key={index} className="support-body">
            <HighlightedText text={para.replace(/\n/g, " ")} terms={terms} />
          </p>
        ))}
      </div>
    </div>
  );
}

/**
 * Option A support view: header card, timeline, survey strip, and the folded
 * original email behind a toggle. The composer below is untouched.
 */
export function SupportTicketView({ ticket, selfName, selfPerson, children }: { ticket: SupportTicket; selfName?: string; selfPerson?: Person; children?: ReactNode }) {
  const [originalOpen, setOriginalOpen] = useState(false);
  const surveyRef = useRef<HTMLDivElement>(null);
  const solved = ticket.status === "solved" || ticket.status === "closed";
  const props: [string, string, string?][] = [
    ...(ticket.ticketId ? [["Ticket", `#${ticket.ticketId}`] as [string, string]] : []),
    ["Agent", ticket.agent ?? `${ticket.company} Support`],
    ...(ticket.openedAt ? [["Opened", dayLabel(ticket.openedAt)] as [string, string]] : []),
    ["Last reply", relativeLabel(ticket.lastReplyAt), stampLabel(ticket.lastReplyAt)],
    ...(ticket.escalated ? [["Escalated", "Specialized team"] as [string, string]] : []),
  ];
  return (
    <article className="support-ticket" aria-label={`${ticket.company} support ticket`}>
      <header className="support-card">
        <div className="support-card-id">
          <span className="support-logo" aria-hidden>
            <LifeBuoy size={22} strokeWidth={1.9} />
          </span>
          <div className="support-card-title">
            <div className="support-title-row">
              <h3>{ticket.company} Support</h3>
              <span className={solved ? "support-chip is-solved" : "support-chip is-open"}>
                <span className="support-dot" aria-hidden />
                {ticket.statusLabel}
              </span>
              {ticket.tags.map((tag) => (
                <span key={tag} className="support-chip is-tag">
                  {tag}
                </span>
              ))}
            </div>
            <p>via {ticket.provider}{ticket.survey ? " · Survey pending" : ""}</p>
          </div>
        </div>
        <dl className="support-props">
          {props.map(([label, value, title]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <PropValue value={value} exact={title} />
              </dd>
            </div>
          ))}
        </dl>
        {ticket.survey ? (
          <button
            type="button"
            className="support-rate"
            onClick={(event) => {
              event.stopPropagation();
              surveyRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
              surveyRef.current?.querySelector<HTMLAnchorElement>("a")?.focus({ preventScroll: true });
            }}
          >
            Rate support
          </button>
        ) : null}
      </header>

      <div className="support-timeline">
        {ticket.entries.map((entry, index) => (
          <Entry key={index} entry={entry} company={ticket.company} selfName={selfName} selfPerson={selfPerson} />
        ))}
      </div>

      {ticket.survey ? (
        <div className="support-survey" ref={surveyRef}>
          <div>
            <p className="support-survey-q">{ticket.survey.question}</p>
            <p className="support-survey-sub">One tap — opens {ticket.company}&rsquo;s survey</p>
          </div>
          <div className="support-faces">
            {ticket.survey.options.map((option) => (
              <SurveyFace key={option.href} option={option} count={ticket.survey!.options.length} />
            ))}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        className="support-original-toggle"
        aria-expanded={originalOpen}
        onClick={(event) => {
          event.stopPropagation();
          setOriginalOpen((open) => !open);
        }}
      >
        <ChevronRight size={13} strokeWidth={2.2} aria-hidden className={originalOpen ? "is-open" : undefined} />
        {originalOpen ? "Hide original email" : "View original email"}
        {ticket.foldedCount > 0
          ? ` · ${ticket.foldedCount} earlier ${ticket.foldedCount === 1 ? "message" : "messages"} folded`
          : ""}
      </button>
      {originalOpen ? <div className="support-original">{children}</div> : null}
    </article>
  );
}
