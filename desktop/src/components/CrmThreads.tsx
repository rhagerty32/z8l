import { useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Hash,
  Link2,
  Paperclip,
  Quote,
  Type,
  Users,
} from "lucide-react";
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
import { copyText } from "../copyLinks";
import { eventMatchesShortcut } from "../shortcuts";
import type { GoogleProfile } from "../desktopApi";
import { useAppPick } from "../store";
import { formatCopiedMessage } from "../threadCopy";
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
import type { Account, Conversation, Message, Person, PersonColor } from "../types";
import { AttachmentList } from "./AttachmentViews";
import { Avatar, AvatarStack } from "./Avatar";
import {
  ContextMenu,
  MenuDivider,
  MenuItem,
  MenuSubmenu,
  restoreContextMenuFocus,
} from "./ContextMenu";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";
import { PluginMenuItems } from "./PluginModals";
import { RecipientName } from "./RecipientName";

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
  account: Account | null;
  google: GoogleProfile | null;
  selfEmails: Set<string>;
  subject: string;
  /** Frozen synthetic conversation + messages for plugin actions. */
  pluginPayload: { conversation: Conversation; messages: Message[] };
  /** Resolve a HubSpot engagement deep link, when the host page can. */
  resolveHubSpotUrl?: (engagementId: string) => Promise<string>;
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

/**
 * Contact card for a CRM person, matching normal threads: hovering (or
 * focusing) the face previews the person card, clicking pins the full
 * profile popover. The preview is owned here — pointer moving from the
 * face into the card keeps it, leaving both dismisses it.
 */
function usePersonCard(person: Person, isSelf: boolean) {
  const [card, setCard] = useState<{ anchor: DOMRect; preview: boolean } | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);
  const cardRef = useRef(card);
  cardRef.current = card;

  const clearTimers = () => {
    if (showTimer.current != null) window.clearTimeout(showTimer.current);
    if (hideTimer.current != null) window.clearTimeout(hideTimer.current);
    showTimer.current = null;
    hideTimer.current = null;
  };
  useEffect(() => clearTimers, []);

  const anchorFor = (el: HTMLElement): DOMRect =>
    profileAnchorRect(el) ?? el.getBoundingClientRect();

  const preview = (el: HTMLElement) => {
    if (cardRef.current && !cardRef.current.preview) return;
    clearTimers();
    openerRef.current = el;
    showTimer.current = window.setTimeout(() => {
      showTimer.current = null;
      if (openerRef.current?.isConnected) {
        setCard({ anchor: anchorFor(openerRef.current), preview: true });
      }
    }, 320);
  };
  const keep = () => {
    if (hideTimer.current != null) window.clearTimeout(hideTimer.current);
    hideTimer.current = null;
  };
  const dismissPreview = () => {
    if (showTimer.current != null) window.clearTimeout(showTimer.current);
    showTimer.current = null;
    if (!cardRef.current?.preview) return;
    keep();
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      setCard((current) => (current?.preview ? null : current));
    }, 500);
  };
  const open = (el: HTMLElement) => {
    clearTimers();
    openerRef.current = el;
    setCard({ anchor: anchorFor(el), preview: false });
  };
  const close = () => {
    clearTimers();
    setCard(null);
  };

  const node = card ? (
    <PersonProfilePopover
      person={person}
      isSelf={isSelf}
      align={isSelf ? "end" : "start"}
      anchor={card.anchor}
      preview={card.preview}
      returnFocus={openerRef.current}
      onClose={close}
      onPointerEnter={keep}
      onPointerLeave={dismissPreview}
    />
  ) : null;

  return { preview, dismissPreview, open, close, node };
}

/** Header face cluster member: thread-face chrome, hover card, click profile. */
function CrmHeaderFace({ person, isSelf }: { person: Person; isSelf: boolean }) {
  const card = usePersonCard(person, isSelf);
  return (
    <>
      <button
        type="button"
        className="thread-face"
        data-profile-toggle=""
        data-person-email={person.email}
        aria-label={`Profile · ${person.name}`}
        onMouseEnter={(event) => card.preview(event.currentTarget)}
        onMouseLeave={card.dismissPreview}
        onFocus={(event) => card.preview(event.currentTarget)}
        onBlur={card.dismissPreview}
        onClick={(event) => card.open(event.currentTarget)}
      >
        <Avatar person={person} size={22} title="" />
        <span className="thread-face-tip" role="tooltip">
          <strong>{person.name}</strong>
          {person.email && person.email.toLowerCase() !== person.name.trim().toLowerCase() ? (
            <em>{person.email}</em>
          ) : null}
        </span>
      </button>
      {card.node}
    </>
  );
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
  const [menu, setMenu] = useState<{ x: number; y: number; returnTo: HTMLElement | null } | null>(
    null,
  );
  const bubbleRef = useRef<HTMLDivElement>(null);
  const personCard = usePersonCard(person, outgoing);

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
      onContextMenu={(event) => {
        const hit = event.target;
        if (hit instanceof Element && hit.closest("input, textarea, [data-z8l-menu]")) return;
        event.preventDefault();
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY, returnTo: bubbleRef.current });
      }}
    >
      <div className="bubble-avatar">
        {showAvatar ? (
          <div
            className="bubble-avatar-face"
            data-person-opener=""
            data-person-surface="thread"
            data-person-email={person.email}
            data-person-self={outgoing ? "1" : "0"}
            onMouseEnter={(event) => personCard.preview(event.currentTarget)}
            onMouseLeave={personCard.dismissPreview}
          >
            <Avatar
              person={person}
              size={ctx.compact ? 22 : 28}
              title={outgoing ? "You" : `Profile · ${person.name}`}
              onClick={(event) => personCard.open(event.currentTarget)}
            />
          </div>
        ) : null}
        {personCard.node}
        {showRail ? <div className="bubble-spine" aria-hidden="true" /> : null}
      </div>
      <div className="bubble-col">
        {showName || !quietTime ? (
          <div className="bubble-meta">
            {showName ? (
              <RecipientName
                message={message}
                people={ctx.people}
                account={ctx.account}
                google={ctx.google}
                outgoing={outgoing}
                label={bubbleSenderLabel(outgoing, person.name)}
                onClick={(event) => personCard.open(event.currentTarget)}
              >
                {bubbleSenderLabel(outgoing, person.name)}
              </RecipientName>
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
          ref={bubbleRef}
          tabIndex={-1}
          data-message-focus=""
          className={["bubble", clamped ? "is-clamped" : ""].filter(Boolean).join(" ")}
          role="group"
          aria-label={`Message from ${bubbleSenderLabel(outgoing, person.name)}`}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key !== "ContextMenu" && !eventMatchesShortcut(event, "openContextMenu")) return;
            event.preventDefault();
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ x: rect.left + 24, y: rect.top + 24, returnTo: bubbleRef.current });
          }}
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
      {menu ? (
        <CrmMessageMenu
          entry={entry}
          ctx={ctx}
          person={person}
          x={menu.x}
          y={menu.y}
          returnTo={menu.returnTo}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * Right-click menu for a CRM message: the read-only slice of the normal
 * message menu — Copy actions and Plugins, no reply/forward/delete.
 * Plugin actions receive the synthesized thread, so sending it to
 * Slack/Linear/Grok/etc. works exactly like a Gmail thread.
 */
function CrmMessageMenu({
  entry,
  ctx,
  person,
  x,
  y,
  returnTo,
  onClose,
}: {
  entry: SynthesizedCrmMessage;
  ctx: ThreadContext;
  person: Person;
  x: number;
  y: number;
  returnTo: HTMLElement | null;
  onClose: () => void;
}) {
  const { crm, message } = entry;
  const done = () => {
    onClose();
    if (returnTo) restoreContextMenuFocus(returnTo);
  };
  const copy = (text: string, label: string) => {
    void copyText(text, label);
    done();
  };
  const visiblePlain =
    messageBubblePlain(message, { hideSignature: true, senderName: person.name }) ||
    message.body;
  const recipients = [...(message.toEmails ?? []), ...(message.ccEmails ?? [])];
  const hubspot = crm.source === "hubspot" && ctx.resolveHubSpotUrl;
  const openInHubSpot = () => {
    const resolve = ctx.resolveHubSpotUrl;
    done();
    if (!resolve) return;
    void resolve(crm.id).then((url) => window.open(url, "_blank", "noopener,noreferrer"));
  };
  const copyHubSpotLink = () => {
    const resolve = ctx.resolveHubSpotUrl;
    done();
    if (!resolve) return;
    void resolve(crm.id).then((url) => copyText(url, "HubSpot link"));
  };
  return (
    <ContextMenu x={x} y={y} returnTo={returnTo} onClose={onClose}>
      <MenuSubmenu label="Copy" icon={<Copy size={14} strokeWidth={1.75} />}>
        <MenuItem
          icon={<Copy size={14} strokeWidth={1.75} />}
          onClick={() =>
            copy(formatCopiedMessage(person.name, message.sentAt, visiblePlain), "message")
          }
        >
          Copy message
        </MenuItem>
        <MenuItem
          icon={<Quote size={14} strokeWidth={1.75} />}
          onClick={() =>
            copy(
              visiblePlain
                .split("\n")
                .map((line) => `> ${line}`)
                .join("\n"),
              "quote",
            )
          }
        >
          Copy as quote
        </MenuItem>
        <MenuDivider />
        <MenuItem
          icon={<AtSign size={14} strokeWidth={1.75} />}
          onClick={() => copy(message.from, "sender email")}
        >
          Copy sender email
        </MenuItem>
        {recipients.length ? (
          <MenuItem
            icon={<Users size={14} strokeWidth={1.75} />}
            onClick={() => copy(recipients.join(", "), "recipients")}
          >
            Copy recipients
          </MenuItem>
        ) : null}
        {ctx.subject ? (
          <MenuItem
            icon={<Type size={14} strokeWidth={1.75} />}
            onClick={() => copy(ctx.subject, "subject")}
          >
            Copy subject
          </MenuItem>
        ) : null}
        {hubspot ? (
          <MenuItem icon={<Link2 size={14} strokeWidth={1.75} />} onClick={copyHubSpotLink}>
            Copy HubSpot link
          </MenuItem>
        ) : null}
        <MenuDivider />
        <MenuItem
          icon={<Hash size={14} strokeWidth={1.75} />}
          onClick={() => copy(crm.id, crm.source === "hubspot" ? "HubSpot ID" : "message ID")}
        >
          {crm.source === "hubspot" ? "Copy HubSpot ID" : "Copy message ID"}
        </MenuItem>
      </MenuSubmenu>
      <MenuDivider />
      <PluginMenuItems
        conversationId={message.conversationID}
        payload={ctx.pluginPayload}
        restore={returnTo}
        onClose={onClose}
      />
      {hubspot ? (
        <>
          <MenuDivider />
          <MenuItem icon={<ExternalLink size={14} strokeWidth={1.75} />} onClick={openInHubSpot}>
            Open in HubSpot
          </MenuItem>
        </>
      ) : null}
    </ContextMenu>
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
  resolveHubSpotUrl,
}: {
  thread: CrmEmailThread;
  focusEmailId?: string | null;
  resolveHubSpotUrl?: (engagementId: string) => Promise<string>;
}) {
  const prefs = useAppPrefs();
  const { account, google, people } = useAppPick(["account", "google", "people"]);
  const synthesized = useMemo(() => synthesizeCrmThread(thread), [thread]);
  const ctx: ThreadContext = useMemo(() => {
    const selfEmails = selfEmailSet(account, google?.email);
    return {
      people,
      account,
      google: google ?? null,
      selfEmails,
      subject: thread.subject,
      pluginPayload: {
        conversation: {
          id: `crm:${thread.id}`,
          accountID: account?.email ?? "",
          mailbox: "inbox",
          inboxTab: null,
          subject: thread.subject,
          participantEmails: thread.participants,
          lastMessageAt: new Date(thread.latestAt || 0).toISOString(),
          unread: false,
          localTitle: null,
          pinnedAt: null,
          preview: thread.snippet,
          messageCount: thread.messages.length,
          attachmentCount: thread.attachmentCount,
        },
        messages: synthesized.map((entry) => entry.message),
      },
      resolveHubSpotUrl,
      runStyle: prefs.threadRunStyle,
      compact: prefs.threadDensity === "compact",
      quoteStyle: prefs.threadQuoteStyle,
      previewCap: previewBodyCap(prefs.messagePreviewLength),
      latestId: synthesized.at(-1)?.message.id,
      focusId: focusEmailId ?? undefined,
      byMessageId: new Map(synthesized.map((entry) => [entry.message.id, entry])),
    };
  }, [account, google, people, prefs, synthesized, focusEmailId, thread, resolveHubSpotUrl]);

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

/** Participant faces for a thread header, like the inbox HeaderPeople cluster:
 *  hover spreads the tooltip + contact card, click opens the full profile. */
export function CrmThreadPeople({ thread }: { thread: CrmEmailThread }) {
  const { account, google, people } = useAppPick(["account", "google", "people"]);
  const selfEmails = selfEmailSet(account, google?.email);
  const faces = thread.participants.map((address) => {
    const known = personForEmail(people, address);
    if (known) return known;
    const entry = thread.messages.find((message) => extractAddress(message.from) === address);
    return fallbackPerson(address, entry?.fromName);
  });
  if (!faces.length) return null;
  const shown = faces.slice(0, 6);
  const rest = faces.slice(6);
  return (
    <div className="thread-people" aria-label={`With ${thread.participants.join(", ")}`}>
      <div className="thread-faces">
        {shown.map((person) => (
          <CrmHeaderFace
            key={person.email}
            person={person}
            isSelf={selfEmails.has(person.email.toLowerCase())}
          />
        ))}
        {rest.length > 0 ? (
          <span className="thread-face thread-face-more">
            <span className="thread-face-count">+{rest.length}</span>
            <span className="thread-face-tip" role="tooltip">
              {rest.map((person) => person.name).join(", ")}
            </span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function CrmThreadList({
  threads,
  focusEmailId,
  hideSingleHeader,
  resolveHubSpotUrl,
}: {
  threads: CrmEmailThread[];
  /** Expand the thread containing this engagement and open that message. */
  focusEmailId?: string | null;
  /** The page header already shows subject + participants (email selection),
   *  so a lone thread must not repeat them above its timeline. */
  hideSingleHeader?: boolean;
  /** Resolve a HubSpot engagement deep link for message menus. */
  resolveHubSpotUrl?: (engagementId: string) => Promise<string>;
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
            <CrmThreadPeople thread={thread} />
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
        <ThreadTimeline
          thread={thread}
          focusEmailId={focusEmailId}
          resolveHubSpotUrl={resolveHubSpotUrl}
        />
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
                <ThreadTimeline
                  thread={thread}
                  focusEmailId={focusEmailId}
                  resolveHubSpotUrl={resolveHubSpotUrl}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
