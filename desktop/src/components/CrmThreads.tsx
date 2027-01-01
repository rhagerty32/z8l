import { useMemo, useState } from "react";
import { ChevronDown, Paperclip } from "lucide-react";
import { relativeDayLabel } from "../contactPageData";
import type { CrmEmail } from "../desktopApi";
import { extractAddress, type CrmEmailThread } from "../hubspotThreads";
import { initialsFrom } from "../person";
import type { Person, PersonColor } from "../types";
import { Avatar, AvatarStack } from "./Avatar";
import { RawHtmlViewer } from "./lazyViews";

/**
 * Consolidated CRM threads, rendered like a normal z8l thread: a subject
 * header with the participants, then messages oldest-first with the newest
 * expanded and older ones folded to a snippet row. When a record has more
 * than one thread they list as thread rows first (newest open); a single
 * thread opens directly. Read-only — bodies render sandboxed exactly like
 * the flat cards this replaced.
 */

const AVATAR_COLORS: PersonColor[] = [
  "purple",
  "green",
  "yellow",
  "cyan",
  "pink",
  "blue",
  "orange",
  "red",
];

function senderName(email: CrmEmail): string {
  if (email.fromName?.trim()) return email.fromName.trim();
  const address = extractAddress(email.from);
  if (!address) return email.from.trim() || "Unknown sender";
  const local = address.split("@")[0] ?? address;
  const words = local.split(/[._-]+/).filter(Boolean);
  if (!words.length) return address;
  return words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}

function personFor(address: string, name?: string): Person {
  const display = name?.trim() || senderName({ from: address } as CrmEmail);
  let hash = 0;
  for (let i = 0; i < address.length; i += 1) hash = (hash * 31 + address.charCodeAt(i)) >>> 0;
  return {
    name: display,
    email: address,
    initials: initialsFrom(display),
    color: AVATAR_COLORS[hash % AVATAR_COLORS.length]!,
  };
}

function fullTime(timestamp: number): string {
  if (!timestamp) return "";
  return new Date(timestamp).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function messageTimeLabel(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const clock = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (sameDay) return clock;
  return `${relativeDayLabel(date.toISOString())} · ${clock}`;
}

function recipientLine(email: CrmEmail): string {
  const parts: string[] = [];
  if (email.to.length) parts.push(`To ${email.to.join(", ")}`);
  if (email.cc.length) parts.push(`Cc ${email.cc.join(", ")}`);
  return parts.join(" · ");
}

function CrmMessage({
  email,
  open,
  onToggle,
}: {
  email: CrmEmail;
  open: boolean;
  onToggle: () => void;
}) {
  const name = senderName(email);
  const address = extractAddress(email.from) || email.from;
  const snippet = email.text.replace(/\s+/g, " ").trim();
  return (
    <li className={open ? "crm-thread-message is-open" : "crm-thread-message"}>
      <button
        type="button"
        className="crm-thread-message-head"
        aria-expanded={open}
        onClick={onToggle}
      >
        <Avatar person={personFor(address, name)} size={30} />
        <span className="crm-thread-message-main">
          <span className="crm-thread-message-from">
            <span className="crm-thread-message-name">{name}</span>
            {address && address !== name ? (
              <span className="crm-thread-message-address">{address}</span>
            ) : null}
          </span>
          {open ? (
            recipientLine(email) ? (
              <span className="crm-thread-message-to">{recipientLine(email)}</span>
            ) : null
          ) : snippet ? (
            <span className="crm-thread-message-snippet">{snippet}</span>
          ) : null}
        </span>
        <span className="crm-thread-message-meta">
          {email.attachmentCount ? (
            <span className="crm-thread-attachments" title={`${email.attachmentCount} attachment${email.attachmentCount === 1 ? "" : "s"} in HubSpot`}>
              <Paperclip size={12} strokeWidth={2} aria-hidden />
              {email.attachmentCount}
            </span>
          ) : null}
          <span title={fullTime(email.timestamp)}>{messageTimeLabel(email.timestamp)}</span>
        </span>
      </button>
      {open ? (
        <div className="crm-thread-message-body">
          {email.redacted ? (
            <p className="contact-page-empty">
              HubSpot withheld this body. Add the sales-email-read scope to the private app to
              read it here.
            </p>
          ) : email.html ? (
            <RawHtmlViewer html={email.html} variant="inline" />
          ) : (
            <pre className="contact-page-crm-text">{email.text}</pre>
          )}
        </div>
      ) : null}
    </li>
  );
}

function ThreadMessages({
  thread,
  focusEmailId,
}: {
  thread: CrmEmailThread;
  focusEmailId?: string | null;
}) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const latestId = thread.messages[thread.messages.length - 1]?.id;
  const isOpen = (email: CrmEmail) =>
    toggled[email.id] ?? (email.id === latestId || email.id === focusEmailId);
  return (
    <ol className="crm-thread-messages">
      {thread.messages.map((email) => (
        <CrmMessage
          key={email.id}
          email={email}
          open={isOpen(email)}
          onToggle={() =>
            setToggled((current) => ({ ...current, [email.id]: !isOpen(email) }))
          }
        />
      ))}
    </ol>
  );
}

function threadMeta(thread: CrmEmailThread): string {
  const parts = [
    `${thread.messages.length} message${thread.messages.length === 1 ? "" : "s"}`,
  ];
  if (thread.duplicateCount) {
    parts.push(
      `${thread.duplicateCount} duplicate${thread.duplicateCount === 1 ? "" : "s"} folded in`,
    );
  }
  return parts.join(" · ");
}

export function CrmThreadList({
  threads,
  focusEmailId,
}: {
  threads: CrmEmailThread[];
  /** Expand the thread containing this engagement and open that message. */
  focusEmailId?: string | null;
}) {
  const focusThreadId = useMemo(
    () =>
      focusEmailId
        ? threads.find((thread) => thread.messages.some((m) => m.id === focusEmailId))?.id
        : undefined,
    [threads, focusEmailId],
  );
  const [toggledThreads, setToggledThreads] = useState<Record<string, boolean>>({});
  const single = threads.length === 1;
  const isThreadOpen = (thread: CrmEmailThread, index: number) =>
    toggledThreads[thread.id] ??
    (single || thread.id === focusThreadId || (!focusThreadId && index === 0));

  if (single) {
    const thread = threads[0]!;
    return (
      <div className="crm-thread is-single">
        <header className="crm-thread-head">
          <h3 className="crm-thread-subject">{thread.subject}</h3>
          <div className="crm-thread-participants">
            <AvatarStack
              people={thread.participants.slice(0, 5).map((address) => personFor(address))}
              size={22}
            />
            <span className="crm-thread-participant-list">
              {thread.participants.join(", ")}
            </span>
          </div>
          <p className="crm-thread-meta">
            {threadMeta(thread)}
            <span className="contact-page-link-badge is-hubspot">HubSpot</span>
          </p>
        </header>
        <ThreadMessages thread={thread} focusEmailId={focusEmailId} />
      </div>
    );
  }

  return (
    <ul className="crm-threads">
      {threads.map((thread, index) => {
        const open = isThreadOpen(thread, index);
        return (
          <li key={thread.id} className={open ? "crm-thread is-open" : "crm-thread"}>
            <button
              type="button"
              className="crm-thread-row"
              aria-expanded={open}
              onClick={() =>
                setToggledThreads((current) => ({ ...current, [thread.id]: !open }))
              }
            >
              <AvatarStack
                people={thread.participants.slice(0, 3).map((address) => personFor(address))}
                size={26}
              />
              <span className="crm-thread-row-main">
                <span className="crm-thread-row-subject">
                  <span className="crm-thread-row-subject-text">{thread.subject}</span>
                  {thread.messages.length > 1 ? (
                    <span className="crm-thread-count">{thread.messages.length}</span>
                  ) : null}
                </span>
                <span className="crm-thread-row-preview">
                  {thread.participants.slice(0, 3).join(", ")}
                  {thread.snippet ? ` — ${thread.snippet}` : ""}
                </span>
              </span>
              <span className="crm-thread-row-meta">
                {thread.attachmentCount ? (
                  <span className="crm-thread-attachments">
                    <Paperclip size={12} strokeWidth={2} aria-hidden />
                    {thread.attachmentCount}
                  </span>
                ) : null}
                <span title={fullTime(thread.latestAt)}>
                  {thread.latestAt
                    ? relativeDayLabel(new Date(thread.latestAt).toISOString())
                    : ""}
                </span>
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  aria-hidden
                  className={open ? "crm-thread-chevron is-open" : "crm-thread-chevron"}
                />
              </span>
            </button>
            {open ? (
              <div className="crm-thread-body">
                <p className="crm-thread-meta">
                  {threadMeta(thread)}
                  <span className="contact-page-link-badge is-hubspot">HubSpot</span>
                </p>
                <ThreadMessages thread={thread} focusEmailId={focusEmailId} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
