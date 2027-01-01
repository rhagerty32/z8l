import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Paperclip } from "lucide-react";
import { previewBodyCap, useAppPrefs } from "../appPrefs";
import { bodyLikelyOverflows } from "../bodyOverflow";
import { relativeDayLabel } from "../contactPageData";
import {
  synthesizeCrmThread,
  type SynthesizedCrmMessage,
} from "../crmThreadSynthesis";
import { messageBubbleHtml, messageBubblePlain } from "../emailHtml";
import { dateSeparator, messageTime, personForEmail, sameClockMinute } from "../format";
import { extractAddress, type CrmEmailThread } from "../hubspotThreads";
import { bubbleName, initialsFrom, isOwnMessage, selfEmailSet } from "../person";
import { useAppPick } from "../store";
import {
  bubbleSenderLabel,
  digestMinCount,
  presentThreadQuote,
  presentTimeline,
  type PresentedItem,
  type RunRole,
  type ThreadRunStyle,
} from "../threadDisplay";
import { namesFromPeople, timelineItems, type BranchRun } from "../timeline";
import type { Message, Person, PersonColor } from "../types";
import { AttachmentList } from "./AttachmentViews";
import { Avatar, AvatarStack } from "./Avatar";

/**
 * Consolidated CRM threads rendered through z8l's normal thread presentation:
 * engagements are synthesized into Gmail-shaped Messages (quote and signature
 * peeled, duplicate quoted history dropped), then run through the same
 * timeline the inbox uses — date separators, grouped sender runs with the
 * spine, same-sender digests, and branch clusters for audience subsets — and
 * drawn with the same bubble-row/bubble/meta classes, fonts, and padding.
 * Read-only: no composer, no reply/forward, bodies sanitized by the same
 * bubble HTML pipeline Gmail mail uses.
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

function senderName(email: string, fromName?: string): string {
  if (fromName?.trim()) return fromName.trim();
  const address = extractAddress(email) || email;
  const local = address.split("@")[0] ?? address;
  const words = local.split(/[._-]+/).filter(Boolean);
  if (!words.length) return address;
  return words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}

function fallbackPerson(address: string, name?: string): Person {
  const display = senderName(address, name);
  let hash = 0;
  for (let i = 0; i < address.length; i += 1) hash = (hash * 31 + address.charCodeAt(i)) >>> 0;
  return {
    name: display,
    email: address,
    initials: initialsFrom(display),
    color: AVATAR_COLORS[hash % AVATAR_COLORS.length]!,
  };
}

type ThreadContext = {
  people: Record<string, Person>;
  selfEmails: Set<string>;
  runStyle: ThreadRunStyle;
  compact: boolean;
  quoteStyle: ReturnType<typeof useAppPrefs>["threadQuoteStyle"];
  previewCap: number | null;
  latestId: string | undefined;
  focusId: string | undefined;
  byMessageId: Map<string, SynthesizedCrmMessage>;
};

function personFor(ctx: ThreadContext, message: Message): Person {
  const known = personForEmail(ctx.people, message.from);
  const name = bubbleName(message, known);
  if (known) {
    return name === known.name ? known : { ...known, name, initials: initialsFrom(name) };
  }
  return fallbackPerson(message.from, name);
}

function recipientLine(message: Message): string {
  const parts: string[] = [];
  if (message.toEmails?.length) parts.push(`To ${message.toEmails.join(", ")}`);
  if (message.ccEmails?.length) parts.push(`Cc ${message.ccEmails.join(", ")}`);
  return parts.join(" · ");
}

function CrmBubble({
  entry,
  ctx,
  grouped,
  runRole,
  previous,
}: {
  entry: SynthesizedCrmMessage;
  ctx: ThreadContext;
  grouped: boolean;
  runRole: RunRole;
  previous?: Message;
}) {
  const { crm, message } = entry;
  const prefs = useAppPrefs();
  const outgoing = isOwnMessage(message, ctx.selfEmails);
  const person = personFor(ctx, message);
  const isLatest = message.id === ctx.latestId;
  const isFocus = crm.id === ctx.focusId;
  const expandable =
    ctx.previewCap != null && !isLatest && !isFocus && bodyLikelyOverflows(message, ctx.previewCap);
  const [bodyOpen, setBodyOpen] = useState(isLatest || isFocus);
  const clamped = expandable && !bodyOpen;
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);

  const hints = { hideSignature: true, senderName: person.name };
  const html = crm.redacted ? "" : messageBubbleHtml(message, hints);
  const plain = crm.redacted ? "" : messageBubblePlain(message, hints);
  const quote = presentThreadQuote(message.quotedBody ?? "", prefs.threadQuoteStyle);
  const signature = message.signatureBody?.trim() ?? "";

  const showName = !grouped;
  const showAvatar = !grouped;
  const quietTime = Boolean(
    grouped && previous && sameClockMinute(previous.sentAt, message.sentAt),
  );
  const showRail = ctx.runStyle === "spine" && (grouped || runRole === "first");
  const recipients = recipientLine(message);
  const attachmentCount = crm.attachments ? message.attachments.length : crm.attachmentCount;
  const unavailableAttachment = message.attachments.find((file) => file.hubspotAttachmentError);

  return (
    <div
      className={[
        "bubble-row",
        outgoing ? "is-out" : "is-in",
        grouped ? "is-grouped" : "",
        ctx.compact ? "is-compact" : "",
        `is-run-${ctx.runStyle}`,
        `is-role-${runRole}`,
      ]
        .filter(Boolean)
        .join(" ")}
      data-message-id={message.id}
    >
      <div className="bubble-avatar">
        {showAvatar ? (
          <div className="bubble-avatar-face">
            <Avatar
              person={person}
              size={ctx.compact ? 22 : 28}
              title={outgoing ? "You" : `${person.name} · ${message.from}`}
            />
          </div>
        ) : null}
        {showRail ? <div className="bubble-spine" aria-hidden="true" /> : null}
      </div>
      <div className="bubble-col">
        {showName || !quietTime ? (
          <div className="bubble-meta">
            {showName ? (
              <strong className="bubble-name" title={message.from}>
                {bubbleSenderLabel(outgoing, person.name)}
              </strong>
            ) : null}
            {!quietTime ? <time dateTime={message.sentAt}>{messageTime(message.sentAt)}</time> : null}
            {attachmentCount ? (
              <span
                className="crm-thread-attachments"
                title={`${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"} in HubSpot`}
              >
                <Paperclip size={12} strokeWidth={2} aria-hidden />
                {attachmentCount}
              </span>
            ) : null}
          </div>
        ) : null}
        {showName && recipients ? (
          <div className="crm-bubble-recipients" title={recipients}>
            {recipients}
          </div>
        ) : null}
        <div
          className={["bubble", clamped ? "is-clamped" : ""].filter(Boolean).join(" ")}
          role="group"
          aria-label={`Message from ${bubbleSenderLabel(outgoing, person.name)}`}
          onClick={(event) => {
            if (!clamped) return;
            const hit = event.target;
            if (hit instanceof Element && hit.closest("a, button, input, textarea")) return;
            setBodyOpen(true);
          }}
        >
          {crm.redacted ? (
            <div className="message-clamp">
              <div className="bubble-body is-plain">
                <p>
                  {crm.source === "hubspot"
                    ? "HubSpot withheld this body. Add the sales-email-read scope to the private app to read it here."
                    : "GoHighLevel returned this email without a readable body."}
                </p>
              </div>
            </div>
          ) : html ? (
            <div className="message-clamp">
              <div
                className="bubble-body is-html"
                dangerouslySetInnerHTML={{ __html: html }}
              />
              {clamped ? <div className="bubble-clamp-fade" /> : null}
            </div>
          ) : plain ? (
            <div className="message-clamp">
              <div className="bubble-body is-plain">
                <p>{plain}</p>
              </div>
              {clamped ? <div className="bubble-clamp-fade" /> : null}
            </div>
          ) : (
            <div className="message-clamp">
              <div className="bubble-body is-plain">
                <p className="crm-bubble-empty">(no body)</p>
              </div>
            </div>
          )}
          {quote.show || signature ? (
            <div className="quote-chips">
              {quote.show ? (
                <button
                  type="button"
                  className={quoteOpen ? "quote-chip is-on" : "quote-chip"}
                  aria-expanded={quoteOpen}
                  title={quote.peek}
                  onClick={(event) => {
                    event.stopPropagation();
                    setQuoteOpen((open) => !open);
                  }}
                >
                  {quote.kind === "peek" ? quote.label : "Quoted"}
                  {quoteOpen ? (
                    <ChevronDown size={12} strokeWidth={2} aria-hidden />
                  ) : (
                    <ChevronRight size={12} strokeWidth={2} aria-hidden />
                  )}
                </button>
              ) : null}
              {signature ? (
                <button
                  type="button"
                  className={signatureOpen ? "quote-chip is-on" : "quote-chip"}
                  aria-expanded={signatureOpen}
                  title={signature.split("\n")[0]}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSignatureOpen((open) => !open);
                  }}
                >
                  Signature
                  {signatureOpen ? (
                    <ChevronDown size={12} strokeWidth={2} aria-hidden />
                  ) : (
                    <ChevronRight size={12} strokeWidth={2} aria-hidden />
                  )}
                </button>
              ) : null}
            </div>
          ) : null}
          {quote.show && quoteOpen ? (
            <blockquote className="bubble-quote crm-bubble-quoted">
              <p>{quote.quoted}</p>
            </blockquote>
          ) : null}
          {signature && signatureOpen ? (
            <div className="bubble-quote is-signature crm-bubble-signature">
              <p>{signature}</p>
            </div>
          ) : null}
          {expandable && (clamped || !isLatest) ? (
            <button
              type="button"
              className="bubble-more"
              aria-expanded={bodyOpen}
              onClick={(event) => {
                event.stopPropagation();
                setBodyOpen((open) => !open);
              }}
            >
              {bodyOpen ? "Show less" : "Show more"}
            </button>
          ) : null}
          <AttachmentList message={message} />
          {unavailableAttachment?.hubspotAttachmentError ? (
            <p className="crm-bubble-empty">{unavailableAttachment.hubspotAttachmentError}</p>
          ) : null}
          {quietTime ? (
            <time className="bubble-hover-time" dateTime={message.sentAt}>
              {messageTime(message.sentAt)}
            </time>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function runRoleInSequence(messages: Message[], index: number): RunRole {
  if (index < 0 || index >= messages.length) return "solo";
  const from = messages[index]!.from.toLowerCase();
  let start = index;
  while (start > 0 && messages[start - 1]!.from.toLowerCase() === from) start -= 1;
  let end = index + 1;
  while (end < messages.length && messages[end]!.from.toLowerCase() === from) end += 1;
  const count = end - start;
  const offset = index - start;
  if (count === 1) return "solo";
  if (offset === 0) return "first";
  if (offset === count - 1) return "last";
  return "middle";
}

function SystemEvent({ email, ctx }: { email: string; ctx: ThreadContext }) {
  const name = ctx.people[email.toLowerCase()]?.name ?? senderName(email);
  return <div className={ctx.compact ? "system-event is-compact" : "system-event"}>{name} was added</div>;
}

function BranchRunView({ run, ctx }: { run: BranchRun; ctx: ThreadContext }) {
  const focusInside = run.entries.some((entry) => ctx.byMessageId.get(entry.message.id)?.crm.id === ctx.focusId);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const collapsed = run.entries.length >= 3 && !(toggled ?? focusInside);
  const title = run.entries.length >= 3 ? `${run.label} · ${run.entries.length} replies` : run.label;
  const contents = collapsed
    ? run.contents.filter(
        (_content, index) =>
          index === 0 || index === run.contents.length - 1,
      )
    : run.contents;
  const branchMessages = contents.flatMap((content) =>
    content.kind === "message" ? [content.entry.message] : [],
  );
  return (
    <div className="branch-run">
      <div className="branch-head">
        <button
          type="button"
          className="branch-toggle"
          aria-expanded={run.entries.length >= 3 ? !collapsed : undefined}
          disabled={run.entries.length < 3}
          onClick={() => setToggled(collapsed)}
        >
          <span>{title}</span>
          {run.entries.length >= 3 ? (
            collapsed ? (
              <ChevronRight size={12} strokeWidth={2} aria-hidden />
            ) : (
              <ChevronDown size={12} strokeWidth={2} aria-hidden />
            )
          ) : null}
        </button>
      </div>
      {contents.map((content) => {
        if (content.kind === "event") {
          return <SystemEvent key={content.event.id} email={content.event.personEmail} ctx={ctx} />;
        }
        const entry = ctx.byMessageId.get(content.entry.message.id);
        if (!entry) return null;
        const index = branchMessages.findIndex((item) => item.id === entry.message.id);
        return (
          <CrmBubble
            key={entry.message.id}
            entry={entry}
            ctx={ctx}
            grouped={content.entry.grouped}
            runRole={runRoleInSequence(branchMessages, index)}
            previous={branchMessages[index - 1]}
          />
        );
      })}
    </div>
  );
}

function PresentedRow({ item, ctx }: { item: PresentedItem; ctx: ThreadContext }) {
  const [digestToggled, setDigestToggled] = useState<boolean | null>(null);
  if (item.kind === "date") {
    return <div className="date-sep">{dateSeparator(item.date)}</div>;
  }
  if (item.kind === "event") {
    return <SystemEvent email={item.event.personEmail} ctx={ctx} />;
  }
  if (item.kind === "senderDigest") {
    const focusInside = item.messages.some(
      (message) => ctx.byMessageId.get(message.id)?.crm.id === ctx.focusId,
    );
    const expanded = digestToggled ?? focusInside;
    const person = personFor(ctx, item.messages[0]!);
    const first = item.messages[0];
    const last = item.messages.at(-1);
    const range =
      first && last
        ? first.sentAt === last.sentAt
          ? messageTime(first.sentAt)
          : `${messageTime(first.sentAt)} – ${messageTime(last.sentAt)}`
        : "";
    const previews = item.messages
      .map((message) => message.body.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(" · ");
    return (
      <div className="sender-digest">
        <button
          type="button"
          className="sender-digest-head"
          aria-expanded={expanded}
          onClick={() => setDigestToggled(!expanded)}
        >
          <Avatar person={person} size={22} />
          <span className="sender-digest-title">
            {person.name} · {item.messages.length} messages
          </span>
          <span className="sender-digest-time">{range}</span>
          {expanded ? (
            <ChevronDown size={12} strokeWidth={2} aria-hidden />
          ) : (
            <ChevronRight size={12} strokeWidth={2} aria-hidden />
          )}
        </button>
        {!expanded && previews ? <p className="sender-digest-peek">{previews}</p> : null}
        {expanded
          ? item.messages.map((message, index) => {
              const entry = ctx.byMessageId.get(message.id);
              if (!entry) return null;
              return (
                <CrmBubble
                  key={message.id}
                  entry={entry}
                  ctx={{ ...ctx, runStyle: ctx.runStyle === "digest" ? "spine" : ctx.runStyle }}
                  grouped
                  runRole={item.runRoles[index] ?? runRoleInSequence(item.messages, index)}
                  previous={item.messages[index - 1]}
                />
              );
            })
          : null}
      </div>
    );
  }
  if (item.kind === "message") {
    const entry = ctx.byMessageId.get(item.message.id);
    if (!entry) return null;
    return (
      <CrmBubble
        entry={entry}
        ctx={ctx}
        grouped={item.grouped}
        runRole={"runRole" in item && item.runRole ? item.runRole : "solo"}
      />
    );
  }
  return (
    <div className="branch-cluster">
      <div className="branch-rail" aria-hidden="true" />
      <div className="branch-runs">
        {item.cluster.runs.map((run) => (
          <BranchRunView key={run.id} run={run} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}

function ThreadTimeline({
  thread,
  focusEmailId,
}: {
  thread: CrmEmailThread;
  focusEmailId?: string | null;
}) {
  const prefs = useAppPrefs();
  const { account, google, people } = useAppPick(["account", "google", "people"]);
  const synthesized = useMemo(() => synthesizeCrmThread(thread), [thread]);
  const ctx: ThreadContext = useMemo(() => {
    const selfEmails = selfEmailSet(account, google?.email);
    return {
      people,
      selfEmails,
      runStyle: prefs.threadRunStyle,
      compact: prefs.threadDensity === "compact",
      quoteStyle: prefs.threadQuoteStyle,
      previewCap: previewBodyCap(prefs.messagePreviewLength),
      latestId: synthesized.at(-1)?.message.id,
      focusId: focusEmailId ?? undefined,
      byMessageId: new Map(synthesized.map((entry) => [entry.message.id, entry])),
    };
  }, [account, google, people, prefs, synthesized, focusEmailId]);

  const presented = useMemo(() => {
    const messages = synthesized.map((entry) => entry.message);
    const names = namesFromPeople(people, ctx.selfEmails);
    // People the roster does not know still get their From-header name in
    // branch labels ("Avinash Nayak", not info@eastlanebay.com).
    const displayName = (email: string) => {
      const known = names.displayName(email);
      if (known !== email) return known;
      const entry = synthesized.find((item) => item.message.from === email.toLowerCase());
      return entry ? senderName(email, entry.crm.fromName) : email;
    };
    const items = timelineItems(messages, { isSelf: names.isSelf, displayName });
    return presentTimeline(items, digestMinCount(prefs.threadRunStyle, prefs.threadAutoDigest));
  }, [synthesized, people, ctx.selfEmails, prefs.threadRunStyle, prefs.threadAutoDigest]);

  return (
    <div className="crm-thread-timeline">
      {presented.map((item) => (
        <PresentedRow key={item.id} item={item} ctx={ctx} />
      ))}
    </div>
  );
}

function sourceBadge(thread: CrmEmailThread): { className: string; label: string } {
  const sources = new Set(thread.messages.map((message) => message.source));
  if (sources.size === 1 && sources.has("gohighlevel")) {
    return { className: "contact-page-link-badge is-gohighlevel", label: "GoHighLevel" };
  }
  if (sources.size > 1) {
    return { className: "contact-page-link-badge is-hubspot", label: "HubSpot + GoHighLevel" };
  }
  return { className: "contact-page-link-badge is-hubspot", label: "HubSpot" };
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

/** Participant faces for a thread header, like the inbox HeaderPeople cluster. */
export function CrmThreadPeople({ thread }: { thread: CrmEmailThread }) {
  const { people } = useAppPick(["people"]);
  const faces = thread.participants.slice(0, 5).map((address) => {
    const known = personForEmail(people, address);
    if (known) return known;
    const entry = thread.messages.find((message) => extractAddress(message.from) === address);
    return fallbackPerson(address, entry?.fromName);
  });
  if (!faces.length) return null;
  return (
    <div className="thread-people" aria-label={`With ${thread.participants.join(", ")}`}>
      <AvatarStack people={faces} size={26} />
    </div>
  );
}

export function CrmThreadList({
  threads,
  focusEmailId,
  hideSingleHeader,
}: {
  threads: CrmEmailThread[];
  /** Expand the thread containing this engagement and open that message. */
  focusEmailId?: string | null;
  /** The page header already shows subject + participants (email selection),
   *  so a lone thread must not repeat them above its timeline. */
  hideSingleHeader?: boolean;
}) {
  const { people } = useAppPick(["people"]);
  const focusThreadId = useMemo(
    () =>
      focusEmailId
        ? threads.find((thread) => thread.messages.some((m) => m.id === focusEmailId))?.id
        : undefined,
    [threads, focusEmailId],
  );
  // One thread open at a time, like navigating Gmail threads: opening a
  // thread closes the previous one instead of stacking timelines.
  const [openThreadId, setOpenThreadId] = useState<string | null | undefined>(undefined);
  const single = threads.length === 1;
  const defaultOpenId = single
    ? threads[0]!.id
    : (focusThreadId ?? threads[0]?.id ?? null);
  const effectiveOpenId = openThreadId === undefined ? defaultOpenId : openThreadId;
  const isThreadOpen = (thread: CrmEmailThread) => thread.id === effectiveOpenId;

  const participantPeople = (thread: CrmEmailThread, limit: number) =>
    thread.participants.slice(0, limit).map((address) => {
      const known = personForEmail(people, address);
      if (known) return known;
      const entry = thread.messages.find(
        (message) => extractAddress(message.from) === address,
      );
      return fallbackPerson(address, entry?.fromName);
    });

  if (single) {
    const thread = threads[0]!;
    return (
      <div className="crm-thread is-single">
        {hideSingleHeader ? null : (
        <header className="crm-thread-head">
          <h3 className="crm-thread-subject">{thread.subject}</h3>
          <div className="crm-thread-participants">
            <AvatarStack people={participantPeople(thread, 5)} size={22} />
            <span className="crm-thread-participant-list">
              {thread.participants.join(", ")}
            </span>
          </div>
          <p className="crm-thread-meta">
            {threadMeta(thread)}
            <span className={sourceBadge(thread).className}>{sourceBadge(thread).label}</span>
          </p>
        </header>
        )}
        <ThreadTimeline thread={thread} focusEmailId={focusEmailId} />
      </div>
    );
  }

  return (
    <ul className="crm-threads">
      {threads.map((thread) => {
        const open = isThreadOpen(thread);
        return (
          <li key={thread.id} className={open ? "crm-thread is-open" : "crm-thread"}>
            <button
              type="button"
              className="crm-thread-row"
              aria-expanded={open}
              onClick={() => setOpenThreadId(open ? null : thread.id)}
            >
              <AvatarStack people={participantPeople(thread, 3)} size={26} />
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
                  <span className={sourceBadge(thread).className}>{sourceBadge(thread).label}</span>
                </p>
                <ThreadTimeline thread={thread} focusEmailId={focusEmailId} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
