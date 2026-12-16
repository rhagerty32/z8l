import { useState } from "react";
import { Check, Clock, ExternalLink, PenLine, X } from "lucide-react";
import type { EsignMark, EsignNotice, EsignPerson, EsignRole } from "./parse";

const ROLE_LABEL: Record<EsignRole, string> = {
  requester: "Requested",
  pending: "Pending",
  signed: "Signed",
  rejected: "Rejected",
  canceled: "Canceled",
};

/**
 * One Google eSignature message, in place of the Drive template.
 * Each email state keeps its own status: request, reminder, one signature,
 * complete, signed copy, rejected, canceled.
 */
export function SignatureCard({ notice }: { notice: EsignNotice }) {
  const signers = notice.people.filter((person) => person.role !== "requester");
  const shown = signers.length > 0 ? signers : notice.people;
  return (
    <section className={`esign-card is-${notice.statusKind}`} aria-label={notice.title ? `eSignature: ${notice.title}` : "eSignature"}>
      <header className="esign-head">
        <PenLine width={14} height={14} strokeWidth={1.75} aria-hidden />
        <span className="esign-brand">eSignature</span>
        <span className={`esign-status is-${notice.statusKind}`}>{notice.statusLabel}</span>
      </header>
      {notice.title ? <h3 className="esign-title">{notice.title}</h3> : null}
      <p className="esign-summary">{notice.summary}</p>
      {notice.note ? <blockquote className="esign-note">{notice.note}</blockquote> : null}
      {shown.length > 0 ? (
        <ul className="esign-people">
          {shown.map((person) => (
            <PersonRow key={`${person.email || person.name}`} person={person} />
          ))}
        </ul>
      ) : null}
      {notice.driveLine ? <p className="esign-drive">{notice.driveLine}</p> : null}
      {notice.actionUrl && notice.actionLabel ? (
        <a className="esign-action" href={notice.actionUrl} target="_blank" rel="noreferrer noopener">
          {notice.actionLabel}
          <ExternalLink width={13} height={13} strokeWidth={1.75} aria-hidden />
        </a>
      ) : null}
    </section>
  );
}

function PersonRow({ person }: { person: EsignPerson }) {
  const when = personWhen(person);
  return (
    <li className={`esign-person is-${person.role}`}>
      <Face person={person} />
      <span className="esign-person-main">
        <span className="esign-person-name">{person.name}</span>
        {when ? <span className="esign-person-when">{when}</span> : null}
      </span>
      <span className="esign-person-role">
        <RoleIcon role={person.role} />
        {ROLE_LABEL[person.role]}
      </span>
    </li>
  );
}

function personWhen(person: EsignPerson): string {
  const parts: string[] = [];
  if (person.requestedAt) parts.push(`Requested ${esignClock(person.requestedAt)}`);
  if (person.signedAt) parts.push(`Signed ${esignClock(person.signedAt)}`);
  else if (person.closedAt && person.role === "rejected") parts.push(`Rejected ${esignClock(person.closedAt)}`);
  else if (person.closedAt && person.role === "canceled") parts.push(`Canceled ${esignClock(person.closedAt)}`);
  return parts.join(" · ");
}

function esignClock(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return time;
  const sameYear = date.getFullYear() === now.getFullYear();
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  return `${day}, ${time}`;
}

function Face({ person }: { person: EsignPerson }) {
  const [broken, setBroken] = useState(false);
  const letter = (person.name.trim()[0] || "?").toUpperCase();
  if (person.photo && !broken) {
    return <img className="esign-face" src={person.photo} alt="" onError={() => setBroken(true)} />;
  }
  return (
    <span className="esign-face is-letter" aria-hidden>
      {letter}
    </span>
  );
}

const PIE_R = 6;
const PIE_C = 2 * Math.PI * PIE_R;

/** The list-row progress mark: a pie, then "1 of 2". Green does not follow the color preset. */
export function EsignListStatus({ mark }: { mark: EsignMark }) {
  const full = mark.kind === "complete" || (mark.total > 0 && mark.signed >= mark.total);
  const frac = mark.total > 0 ? Math.min(1, mark.signed / mark.total) : 0;
  const spoken = mark.kind === "rejected" || mark.kind === "canceled" ? mark.label : `${mark.signed} of ${mark.total} signed`;
  return (
    <span className={`esign-list is-${mark.kind}`} title={spoken} aria-label={spoken}>
      <svg className="esign-pie" width="14" height="14" viewBox="0 0 16 16" aria-hidden>
        <circle className="esign-pie-track" cx="8" cy="8" r={PIE_R} />
        {full ? (
          <circle className="esign-pie-fill" cx="8" cy="8" r={PIE_R} />
        ) : frac > 0 ? (
          <circle
            className="esign-pie-fill"
            cx="8"
            cy="8"
            r={PIE_R}
            strokeDasharray={`${frac * PIE_C} ${PIE_C}`}
            transform="rotate(-90 8 8)"
          />
        ) : null}
      </svg>
      <span className="esign-list-label">{mark.label}</span>
    </span>
  );
}

function RoleIcon({ role }: { role: EsignRole }) {
  if (role === "signed") return <Check width={11} height={11} strokeWidth={2} aria-hidden />;
  if (role === "pending" || role === "requester") return <Clock width={11} height={11} strokeWidth={1.75} aria-hidden />;
  if (role === "rejected" || role === "canceled") return <X width={11} height={11} strokeWidth={2} aria-hidden />;
  return null;
}
