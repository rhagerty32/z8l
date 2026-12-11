/**
 * Collaborative Spaces inside the Spaces view (Figma 311:295172): CS1 top-bar pill, member stack and
 * Everyone filter, teammate thread rows with Via / Pinned / Archived pills; CS4 read-only reader with
 * archived bodies and the read-only footer; CS6 shared Configure sections and rail; CS6d near-cap warning.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  AlertTriangle,
  Archive,
  AtSign,
  ChevronDown,
  Cloud,
  Copy,
  File,
  FileCode,
  FileText,
  HardDrive,
  LogOut,
  Lock,
  Mail,
  MessageSquarePlus,
  Pin,
  Quote,
  RotateCcw,
  Ban,
  Type,
  Users,
  UserPlus,
} from "lucide-react";
import type { Conversation, Message, Person } from "../../types";
import { actions } from "../../store";
import { dateSeparator, messageTime, relativeListTime } from "../../format";
import { messageBubbleHtml, messageBubblePlain } from "../../emailHtml";
import { editorPlainText } from "../../editorSettings";
import { formatCopiedMessage } from "../../threadCopy";
import { ContextMenu, MenuDivider, MenuItem, MenuSubmenu, restoreContextMenuFocus } from "../ContextMenu";
import { RawMessageSheet, type RawSection } from "../Thread";
import { threadRowGeometry, type ThreadListSettings } from "../../threadListSettings";
import { ThreadRowBody } from "../ThreadRowBody";
import { Avatar } from "../Avatar";
import type { Space } from "../../spaces/spaceTypes";
import {
  activityText,
  firstName,
  sharePercents,
  storageLevel,
  viaLabel,
  type MergedItem,
  type SharedMember,
  type SharedMessage,
  type SharedThread,
  type SharedView,
  type ThreadFilter,
  storageBytes,
} from "../../spaces/sharedModel";
import { sharedActions, useShared, type SharedBody } from "../../spaces/sharedStore";
import { PersonAvatar, RailSec, formatBytes, personFor, shortDay } from "./spaceUi";

import "./shared.css";

// ---------------------------------------------------------------------------------------------------
// Pills
// ---------------------------------------------------------------------------------------------------

export function SharedPill({ count, title }: { count: number; title?: string }) {
  return (
    <span className="cs-pill is-shared" title={title}>
      <Users aria-hidden />
      Shared · {count}
    </span>
  );
}

/** Faces of the members who have this thread. Hover names each person. */
export function ThreadOwners({ ids, view, people }: { ids: string[]; view: SharedView; people: Record<string, Person> }) {
  const members = ids.map((id) => view.members.find((m) => m.userId === id)).filter((m): m is SharedMember => Boolean(m));
  if (members.length === 0) return null;
  const label = members.map((m) => (m.isMe ? `${m.name} (you)` : m.name)).join(", ");
  const shown = members.slice(0, 3);
  return (
    <span className="cs-owners" title={label} aria-label={label}>
      {shown.map((m) => (
        <PersonAvatar key={m.userId} email={m.email} name={m.name} people={people} size={14} />
      ))}
      {members.length > shown.length ? <span className="cs-owners-more">+{members.length - shown.length}</span> : null}
    </span>
  );
}

export function ViaPill({ via, view, people }: { via: string[]; view: SharedView; people: Record<string, Person> }) {
  const first = view.members.find((m) => m.userId === via[0]);
  if (!first) return null;
  const person = personFor(first.email, people, first.name);
  return (
    <span className="cs-pill is-via" title={`From ${viaLabel(via, view.members)}’s inbox`}>
      <Avatar person={person} size={14} />
      Via {firstName(first.name)}
      {via.length > 1 ? ` +${via.length - 1}` : ""}
    </span>
  );
}

export function StatusPill({ thread }: { thread: SharedThread }) {
  if (thread.pinned)
    return (
      <span className="cs-pill is-pinned">
        <Pin aria-hidden />
        Pinned
      </span>
    );
  if (thread.archived)
    return (
      <span className="cs-pill is-archived">
        {thread.archived === "storage" ? <HardDrive aria-hidden /> : <Archive aria-hidden />}
        {thread.archived === "storage" ? "Archived · storage" : "Archived · 90d"}
      </span>
    );
  return null;
}

// ---------------------------------------------------------------------------------------------------
// CS1 · Top bar member stack
// ---------------------------------------------------------------------------------------------------

export function MemberStack({ view, people }: { view: SharedView | null; people: Record<string, Person> }) {
  const members = view?.members ?? [];
  if (members.length === 0) return null;
  const shown = members.slice(0, 4);
  const more = members.length - shown.length;
  return (
    <span className="cs-stack" aria-label={`${members.length} members`}>
      {shown.map((m) => (
        <PersonAvatar key={m.userId} email={m.email} name={m.name} people={people} size={22} />
      ))}
      {more > 0 ? <span className="cs-stack-more">+{more}</span> : null}
    </span>
  );
}

export function FilterSelect({ spaceId, value }: { spaceId: string; value: ThreadFilter }) {
  const label = value === "mine" ? "Mine" : value === "teammates" ? "Teammates" : "Everyone";
  return (
    <label className="cs-filter">
      {label}
      <ChevronDown aria-hidden />
      <select aria-label="Whose threads" value={value} onChange={(e) => sharedActions.setFilter(spaceId, e.target.value as ThreadFilter)}>
        <option value="everyone">Everyone</option>
        <option value="mine">Mine</option>
        <option value="teammates">Teammates</option>
      </select>
    </label>
  );
}

// ---------------------------------------------------------------------------------------------------
// CS1 · Teammate thread row
// ---------------------------------------------------------------------------------------------------

export function SharedThreadRow({
  item,
  view,
  people,
  tl,
  selfEmails,
  selected,
  onOpen,
}: {
  item: Extract<MergedItem<{ id: string; lastAt: number }>, { kind: "shared" }>;
  view: SharedView;
  people: Record<string, Person>;
  tl: ThreadListSettings;
  selfEmails: Set<string>;
  selected: boolean;
  onOpen: () => void;
}) {
  const th = item.thread;
  const geo = threadRowGeometry(tl, false);
  // Like Figma CS1/CS4: the outside people on the thread; teammates show as the Via pill instead.
  const org = view.orgDomain ? `@${view.orgDomain}` : null;
  const all = [...new Set([...th.messages].reverse().map((m) => m.from))].filter((e) => !selfEmails.has(e));
  const outside = org ? all.filter((e) => !e.endsWith(org)) : all;
  const senders = outside.length > 0 ? outside : all;
  const names = senders.map((e) => firstOrFull(people[e]?.name || th.messages.find((m) => m.from === e)?.fromName || e, senders.length > 1));
  const sender = names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ") || "Teammate";
  const last = th.messages[th.messages.length - 1];
  const face = senders[0] ? personFor(senders[0], people, th.messages.find((m) => m.from === senders[0])?.fromName) : null;
  const avatarSize = ([20, 22, 28] as const)[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1];
  const attach = th.messages.reduce((n, m) => n + m.attachments.length, 0);
  const pill = <StatusPill thread={th} />;
  return (
    <div
      className={["conv-row", "tl-row", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
      data-shared-root={th.rootKey}
      data-tl-density={tl.density}
      data-tl-unread={tl.unread}
      style={{ "--conv-row-height": `${geo.height}px`, "--tl-pad": `${geo.pad}px`, "--tl-first-lh": `${geo.firstLine}px` } as CSSProperties}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen();
      }}
    >
      <span className="unread-dot is-off" />
      <ThreadRowBody
        tl={tl}
        wide={false}
        sender={sender}
        senderMarks={<ThreadOwners ids={item.thread.sources} view={view} people={people} />}
        subject={th.subject || "(no subject)"}
        preview={last?.snippet ?? ""}
        hasPreview={Boolean(last?.snippet)}
        time={relativeListTime(new Date(th.lastAt).toISOString())}
        attachCount={attach}
        messageCount={th.messages.length}
        labels={th.pinned || th.archived ? pill : undefined}
        avatar={tl.avatars && face ? <Avatar person={face} size={avatarSize} /> : null}
      />
    </div>
  );
}

function firstOrFull(name: string, short: boolean) {
  return short ? firstName(name) : name;
}

// ---------------------------------------------------------------------------------------------------
// CS4 · Read-only reader
// ---------------------------------------------------------------------------------------------------

export function SharedReader({ space, view, thread, via, people, selfEmails }: { space: Space; view: SharedView; thread: SharedThread; via: string[]; people: Record<string, Person>; selfEmails: Set<string> }) {
  const bodies = useShared((s) => s.bodies);
  const source = view.members.find((m) => m.userId === via[0]) ?? null;
  const sourceFirst = source ? firstName(source.name) : "a teammate";
  useEffect(() => {
    for (const m of thread.messages) if (m.body.kind === "hot") void sharedActions.loadBody(view.spaceId, m.body.blobId);
  }, [thread.rootKey, view.spaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const others = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of thread.messages) if (!selfEmails.has(m.from)) seen.set(m.from, m.fromName);
    return [...seen.entries()].map(([email, name]) => personFor(email, people, name));
  }, [thread, people, selfEmails]);
  const groups = useMemo(() => {
    const out: { label: string; items: SharedMessage[] }[] = [];
    for (const m of thread.messages) {
      const label = dateSeparator(new Date(m.sentAt).toISOString());
      if (out[out.length - 1]?.label === label) out[out.length - 1]!.items.push(m);
      else out.push({ label, items: [m] });
    }
    return out;
  }, [thread]);
  return (
    <div className="cs-reader" aria-label={`${thread.subject} · read-only`}>
      <header className="cs-reader-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span className="cs-reader-kicker">Conversation</span>
          <div className="cs-reader-title">
            <h2>{thread.subject || "(no subject)"}</h2>
            <span className="cs-pill is-readonly">
              <Lock aria-hidden />
              Read-only
            </span>
            <ViaPill via={via} view={view} people={people} />
          </div>
        </div>
        <span className="cs-reader-people">
          <span className="cs-stack">
            {others.slice(0, 3).map((p) => (
              <Avatar key={p.email} person={p} size={20} />
            ))}
          </span>
          <span className="sp-trunc">{others.map((p) => p.name).join(", ")}</span>
        </span>
      </header>
      <div className="cs-reader-body">
        {groups.map((g) => (
          <div key={g.label} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <span className="cs-day">{g.label}</span>
            {g.items.map((m) => (
              <SharedMessageView key={m.key} space={space} view={view} thread={thread} message={m} people={people} body={m.body.kind === "hot" ? bodies[m.body.blobId] : undefined} sourceFirst={sourceFirst} />
            ))}
          </div>
        ))}
      </div>
      <ReadOnlyFooter space={space} view={view} thread={thread} source={source} />
    </div>
  );
}

function SharedMessageView({
  space,
  view,
  thread,
  message,
  people,
  body,
  sourceFirst,
}: {
  space: Space;
  view: SharedView;
  thread: SharedThread;
  message: SharedMessage;
  people: Record<string, Person>;
  body: SharedBody | undefined;
  sourceFirst: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [raw, setRaw] = useState<RawSection | null>(null);
  const pinnedFile = message.attachments.some((a) => a.pinned);
  const pinner = message.pinned || pinnedFile ? sourceFirst : null;
  const b = body;
  const text = b?.status === "ok" ? b.text : message.snippet;
  const html = b?.status === "ok" ? b.html : undefined;
  const closeMenu = () => setMenu(null);
  const copyVisible = () => {
    void navigator.clipboard.writeText(formatCopiedMessage(message.fromName || message.from, new Date(message.sentAt).toISOString(), sharedVisibleText(message, text, html)));
  };
  return (
    <div
      ref={rowRef}
      className={menu || raw ? "cs-msg is-menu" : "cs-msg"}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <PersonAvatar email={message.from} name={message.fromName} people={people} size={20} />
      <div className="cs-msg-head">
        <span className="cs-msg-from">{message.fromName}</span>
        <span className="cs-msg-time">{messageTime(new Date(message.sentAt).toISOString())}</span>
        {pinnedFile || message.pinned ? (
          <span className="cs-pill is-pinned">
            <Pin aria-hidden />
            {message.pinned ? "Pinned" : "Pinned file"}
          </span>
        ) : null}
        <span className="sp-grow" />
        <button
          type="button"
          className="sp-iconbtn cs-msg-pin"
          aria-label={message.pinned ? "Unpin message" : "Pin message"}
          title={message.pinned ? "Unpin from Space" : "Pin to Space · kept past the 90-day cull"}
          onClick={() => void sharedActions.pin(view.spaceId, message.key, null, !message.pinned)}
        >
          <Pin aria-hidden />
        </button>
      </div>
      {message.body.kind === "archived" || b?.status === "archived" ? (
        <ArchivedBody reason={message.body.kind === "archived" ? message.body.reason : b?.status === "archived" ? b.reason : "ttl"} who={sourceFirst} />
      ) : b?.status === "ok" ? (
        <SharedBubble message={message} text={b.text} html={b.html} />
      ) : (
        <div className="cs-msg-body" style={{ color: "var(--sp-text-2)" }}>
          {message.snippet}
          {b?.status === "loading" ? "…" : ""}
        </div>
      )}
      {message.attachments.length > 0 ? (
        <div className="cs-msg-files">
          {message.attachments.map((a) => (
            <FileTile key={a.idx} spaceId={view.spaceId} file={a} />
          ))}
          {pinner ? (
            <span className="cs-pin-note">
              <Pin aria-hidden />
              Pinned to {space.name} by {pinner} · kept past the 90-day cull
            </span>
          ) : null}
        </div>
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={rowRef.current} onClose={closeMenu}>
          <MenuSubmenu label="Copy" icon={<Copy size={14} strokeWidth={1.75} />}>
            <MenuItem
              icon={<Copy size={14} strokeWidth={1.75} />}
              onClick={() => {
                copyVisible();
                const target = rowRef.current;
                closeMenu();
                if (target) restoreContextMenuFocus(target);
              }}
            >
              Copy message
            </MenuItem>
            <MenuItem
              icon={<Quote size={14} strokeWidth={1.75} />}
              onClick={() => {
                const visible = sharedVisibleText(message, text, html);
                void navigator.clipboard.writeText(visible.split("\n").map((line) => (line.startsWith(">") ? line : `> ${line}`)).join("\n"));
                const target = rowRef.current;
                closeMenu();
                if (target) restoreContextMenuFocus(target);
              }}
            >
              Copy as quote
            </MenuItem>
            <MenuDivider />
            <MenuItem
              icon={<Type size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(thread.subject);
                closeMenu();
              }}
            >
              Copy subject
            </MenuItem>
            <MenuItem
              icon={<AtSign size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(message.from);
                closeMenu();
              }}
            >
              Copy sender email
            </MenuItem>
          </MenuSubmenu>
          <MenuDivider />
          <MenuSubmenu label="View raw" icon={<FileCode size={14} strokeWidth={1.75} />}>
            <div className="menu-kicker">Raw</div>
            <MenuItem onClick={() => { setRaw("headers"); closeMenu(); }}>Headers</MenuItem>
            <MenuItem onClick={() => { setRaw("plain"); closeMenu(); }}>Plain body</MenuItem>
            <MenuItem disabled={!html} onClick={() => { if (!html) return; setRaw("html"); closeMenu(); }}>
              Rendered HTML
            </MenuItem>
          </MenuSubmenu>
        </ContextMenu>
      ) : null}
      {raw ? (
        <RawMessageSheet
          state={{ people }}
          conversation={sharedRawConversation(thread, message)}
          message={sharedRawMessage(thread, message, text, html)}
          section={raw}
          returnFocus={rowRef.current}
          onSection={setRaw}
          onClose={() => setRaw(null)}
        />
      ) : null}
    </div>
  );
}

function sharedVisibleText(message: SharedMessage, text: string, html?: string): string {
  const source = { id: `shared:${message.key}`, body: text, htmlBody: html, from: message.from };
  const hints = { hideSignature: true, senderName: message.fromName };
  const safe = messageBubbleHtml(source, hints);
  if (safe) return editorPlainText(safe);
  return messageBubblePlain(source, hints) || text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function sharedRawConversation(thread: SharedThread, message: SharedMessage): Conversation {
  return {
    id: `shared:${thread.rootKey}`,
    accountID: "",
    mailbox: "inbox",
    inboxTab: null,
    subject: thread.subject,
    participantEmails: [message.from, ...message.to, ...message.cc],
    lastMessageAt: new Date(message.sentAt).toISOString(),
    unread: false,
    localTitle: null,
    pinnedAt: null,
  };
}

function sharedRawMessage(thread: SharedThread, message: SharedMessage, text: string, html?: string): Message {
  return {
    id: message.key,
    conversationID: `shared:${thread.rootKey}`,
    from: message.from,
    fromName: message.fromName,
    sentAt: new Date(message.sentAt).toISOString(),
    body: text,
    htmlBody: html,
    rawHtmlBody: html,
    recipientEmails: [...message.to, ...message.cc],
    attachments: [],
  };
}

/** Same peel as a normal thread: signature leaves the body, and HTML keeps the real line breaks. */
function SharedBubble({ message, text, html }: { message: SharedMessage; text: string; html?: string }) {
  const view = useMemo(() => {
    const source = { id: `shared:${message.key}`, body: text, htmlBody: html, from: message.from };
    const hints = { hideSignature: true, senderName: message.fromName };
    const safe = messageBubbleHtml(source, hints);
    if (safe) return { kind: "html" as const, html: safe };
    const plain = messageBubblePlain(source, hints) || text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return { kind: "plain" as const, text: plain };
  }, [message.key, message.from, message.fromName, text, html]);
  if (view.kind === "html") {
    return <div className="cs-msg-body bubble-body is-html" dangerouslySetInnerHTML={{ __html: view.html }} />;
  }
  return <div className="cs-msg-body is-plain">{view.text}</div>;
}

function FileTile({ spaceId, file }: { spaceId: string; file: SharedMessage["attachments"][number] }) {
  const [busy, setBusy] = useState(false);
  const ext = (file.filename.split(".").pop() ?? "").toUpperCase().slice(0, 4) || "FILE";
  const off = !file.blobId || file.archived !== null;
  const meta = file.archived ? (file.archived === "storage" ? "Archived · storage" : "Archived · 90d") : file.skipped ? (file.skipped === "too_large" ? "Over 50 MB · not shared" : "Not shared") : `${ext} · ${formatBytes(file.size)}`;
  const open = async () => {
    if (off || busy || !file.blobId) return;
    setBusy(true);
    try {
      const api = (await import("../../desktopApi")).desktopAPI();
      const r = await api?.sharedFile?.(spaceId, file.blobId);
      if (r && r.ok && r.dataURL) {
        const a = document.createElement("a");
        a.href = r.dataURL;
        a.download = file.filename;
        a.click();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={off ? "cs-file is-archived" : "cs-file"} onClick={() => void open()} title={file.filename} disabled={off}>
      <span className="cs-file-well">{/pdf|doc|txt/i.test(ext) ? <FileText aria-hidden /> : <File aria-hidden />}</span>
      <span className="cs-file-name">{file.filename}</span>
      <span className="cs-file-meta">{busy ? "Opening…" : meta}</span>
    </button>
  );
}

/** Collab/Archived Body: stands in for a removed message body. */
export function ArchivedBody({ reason, who }: { reason: "ttl" | "storage"; who: string }) {
  return (
    <div className="cs-archived">
      {reason === "storage" ? <HardDrive aria-hidden /> : <Archive aria-hidden />}
      <div className="cs-copy">
        <span className="cs-archived-title">{reason === "storage" ? "Body evicted to stay under the 10 GB bucket cap · Metadata & pinned files remain" : "Body archived after 90 days · Timeline & subject kept"}</span>
        <span className="cs-archived-detail">People, date and subject stay searchable in this Space. Need the original? Ask {who} to forward it.</span>
      </div>
    </div>
  );
}

/** Collab/Read-Only Footer: replaces the composer on a teammate thread I am not on. */
function ReadOnlyFooter({ space, view, thread, source }: { space: Space; view: SharedView; thread: SharedThread; source: SharedMember | null }) {
  const busy = useShared((s) => s.busy);
  const first = source ? firstName(source.name) : "your teammate";
  const askLoopIn = () => {
    if (!source) return;
    void sharedActions.loopIn(view.spaceId, source.userId);
    actions().closeSpaces();
    actions().beginCompose({
      to: source.email,
      toEmails: [source.email],
      subject: `Loop me in: ${thread.subject}`.slice(0, 300),
      body: `Hi ${first},\n\nCould you loop me in on “${thread.subject}”? I can see it in our ${space.name} Space, but I’m not on the thread.\n\nThanks!`,
    });
  };
  return (
    <div className="cs-ro-foot">
      <span className="cs-tile is-lg">
        <Lock aria-hidden />
      </span>
      <div className="cs-copy">
        <span className="cs-ro-line">
          <strong>Via {source ? `${source.name}’s` : "a teammate’s"} inbox</strong>
          <span style={{ color: "var(--sp-text-3)" }}>·</span>
          Read-only
        </span>
        <span className="cs-ro-detail">You’re not on this thread, so there’s no reply box. Replies stay with {first}.</span>
      </div>
      {source ? (
        <button type="button" className="sp-btn is-neutral" disabled={busy} onClick={askLoopIn}>
          <MessageSquarePlus aria-hidden />
          Ask {first} to loop me in
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// CS6 · Configure: Members, Your shared mail, Shared storage & retention; rail; CS6d warning
// ---------------------------------------------------------------------------------------------------

function SecHead({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="sp-cfg-sec-head">
      <span className="sp-t-section">{title}</span>
      <span className="sp-grow" />
      {hint ? <span className="sp-t-count sp-c3">{hint}</span> : null}
      {action}
    </div>
  );
}

function memberShareLabel(percent: number): string {
  return `${percent}% of threads`;
}

export function SharedConfigureSections({
  space,
  view,
  people,
  threads,
  mine,
  localTotal,
  countFor,
}: {
  space: Space;
  view: SharedView;
  people: Record<string, Person>;
  threads: number;
  mine: number;
  localTotal: number;
  countFor: (userId: string) => number;
}) {
  const busy = useShared((s) => s.busy);
  const isOwner = view.me?.role === "owner";
  const report = useShared((s) => s.reports[view.spaceId]);
  const syncing = useShared((s) => {
    const beat = s.localSync[view.spaceId];
    return Boolean(beat && beat.total > 0 && beat.done < beat.total);
  });
  const sharePct = useMemo(() => sharePercents(view.members.map((m) => countFor(m.userId))), [view.members, countFor]);
  const myThreads = view.threads.filter((t) => view.me && t.sources.includes(view.me.userId));
  const myMsgs = myThreads.reduce((n, t) => n + t.messages.filter((m) => view.me && m.sources.includes(view.me.userId)).length, 0);
  const st = view.storage;
  const level = storageLevel(st);
  const spaceBytes = (st?.spaceHot ?? 0) + (st?.spacePinned ?? 0);
  const otherBytes = Math.max(0, (st?.bucket ?? 0) - spaceBytes);
  const budget = st?.budget ?? 10_000_000_000;
  const pct = (n: number) => `${Math.min(100, (n / budget) * 100).toFixed(2)}%`;
  void report;
  return (
    <>
      <section>
        <SecHead
          title="Members"
          hint={`${view.members.length} ${view.members.length === 1 ? "member" : "members"}${view.invites.length ? ` · ${view.invites.length} pending` : ""}`}
          action={
            <button type="button" className="sp-btn is-neutral" style={{ marginLeft: 8 }} onClick={() => sharedActions.open({ kind: "invite", localId: space.id })}>
              <UserPlus aria-hidden />
              Invite
            </button>
          }
        />
        <div className="cs-card">
          {view.members.map((m, i) => (
            <div key={m.userId} className="cs-row" style={{ minHeight: 48, padding: "8px 14px" }}>
              <PersonAvatar email={m.email} name={m.name} people={people} size={24} />
              <div className="cs-who">
                <span className="cs-name sp-trunc">
                  {m.name}
                  {m.isMe ? " (you)" : ""}
                </span>
                <span className="cs-email sp-trunc">{m.email}</span>
              </div>
              <span className={m.role === "owner" ? "cs-pill is-owner" : "cs-pill is-role"}>{m.role === "owner" ? "Owner" : "Member"}</span>
              <span className="cs-right">
                <span className="cs-meta">
                  {memberShareLabel(sharePct[i] ?? 0)}
                </span>
              </span>
            </div>
          ))}
          {view.invites.map((i) => (
            <div key={i.id} className="cs-row" style={{ minHeight: 48, padding: "8px 14px" }}>
              {i.outside ? (
                <span className="cs-tile" style={{ width: 24, height: 24, borderRadius: 12 }}>
                  <Mail aria-hidden style={{ width: 12, height: 12 }} />
                </span>
              ) : (
                <PersonAvatar email={i.email} people={people} size={24} />
              )}
              <div className="cs-who">
                <span className="cs-name sp-trunc">{i.outside ? i.email : (people[i.email]?.name ?? i.email.split("@")[0])}</span>
                <span className="cs-email sp-trunc">
                  {i.outside ? `Outside ${view.orgDomain}` : i.email} · invited {shortDay(i.createdAt, Date.now()).toLowerCase() === "today" ? "today" : shortDay(i.createdAt, Date.now())}
                </span>
              </div>
              <span className="cs-pill is-pending">Pending</span>
              <span className="cs-right">
                {isOwner ? (
                  <>
                    <button type="button" className="cs-link" disabled={busy} onClick={() => void sharedActions.resend(i.id)}>
                      Resend
                    </button>
                    <button type="button" className="cs-link is-danger" disabled={busy} onClick={() => void sharedActions.revoke(i.id)}>
                      Revoke
                    </button>
                  </>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <SecHead title="Your shared mail" hint="Per message · quoted replies stripped" />
        <div className="cs-card">
          <div className="cs-row is-wide">
            <span className="cs-tile">
              <Users aria-hidden />
            </span>
            <div className="cs-copy">
              <span className="cs-copy-title">Share my matching mail with {space.name}</span>
              {view.contribute && syncing && localTotal > 0 && myThreads.length < localTotal ? (
                <>
                  <span className="cs-copy-detail">
                    {myThreads.length} of {localTotal} threads · {myMsgs} {myMsgs === 1 ? "message" : "messages"} shared so far
                  </span>
                  <span
                    className="sp-progress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={localTotal}
                    aria-valuenow={myThreads.length}
                    aria-label="Share progress"
                    style={{ marginTop: 6 }}
                  >
                    <span style={{ width: `${Math.min(100, Math.round((myThreads.length / localTotal) * 100))}%` }} />
                  </span>
                </>
              ) : (
                <span className="cs-copy-detail">
                  {mine} of {threads} {threads === 1 ? "thread" : "threads"} · {myMsgs} {myMsgs === 1 ? "message" : "messages"}
                </span>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={view.contribute}
              aria-label={`Share my matching mail with ${space.name}`}
              className={view.contribute ? "sp-switch is-on" : "sp-switch"}
              disabled={busy}
              onClick={() => void sharedActions.setContribute(space, !view.contribute)}
            />
          </div>
          <ExcludedRow space={space} view={view} people={people} />
        </div>
      </section>

      <section>
        <SecHead title="Shared storage & retention" hint="Private Cloudflare R2 bucket" />
        {level !== "ok" && st ? <StorageWarning st={st} /> : null}
        <div className="cs-card" style={level !== "ok" ? { marginTop: 8 } : undefined}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 14px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="cs-copy-title sp-grow">
                {storageBytes(st?.bucket ?? 0)} of {storageBytes(budget)} bucket · {storageBytes(spaceBytes)} this Space · {storageBytes(st?.spacePinned ?? 0)} pinned
              </span>
              <span className="cs-meta">Eviction starts at {storageBytes(st?.evictTrigger ?? 9_000_000_000)}</span>
            </div>
            <div className="cs-meter">
              <span style={{ width: pct(spaceBytes) }} />
              <span className="is-soft" style={{ width: pct(otherBytes) }} />
            </div>
            <div className="cs-legend">
              <span>
                <i />
                This Space · {storageBytes(spaceBytes)}
              </span>
              <span>
                <i className="is-soft" />
                Other Spaces · {storageBytes(otherBytes)}
              </span>
              <span>
                <Pin aria-hidden style={{ width: 11, height: 11, color: "var(--sp-text-3)" }} />
                {storageBytes(st?.spacePinned ?? 0)} pinned (this Space)
              </span>
              <span className="sp-grow" />
              <span style={{ color: "var(--sp-text-3)" }}>
                {st?.files ?? 0} {st?.files === 1 ? "file" : "files"}
              </span>
            </div>
          </div>
          <div className="cs-policies">
            <Policy icon={<Archive aria-hidden />} title="Mail stays in the Space" detail="Bodies and files stay. Near the 10 GB cap, the oldest unpinned files go first." />
            <Policy icon={<Pin aria-hidden />} title="Pins never expire" detail="Pin a file or thread to keep it. Pins count toward the cap." />
            <Policy icon={<RotateCcw aria-hidden />} title="Oldest files go first" detail="Files up to 50 MB (Gmail receive limit). Near the cap, the oldest unpinned files are removed." />
          </div>
        </div>
      </section>
    </>
  );
}

function Policy({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return (
    <div className="cs-policy">
      <div className="cs-policy-head">
        <span className="cs-tile is-sm">{icon}</span>
        <span className="cs-copy-title">{title}</span>
      </div>
      <span className="cs-copy-detail">{detail}</span>
    </div>
  );
}

function ExcludedRow({ space, view, people }: { space: Space; view: SharedView; people: Record<string, Person> }) {
  const busy = useShared((s) => s.busy);
  const me = view.me?.userId;
  void people;
  return (
    <div className="cs-row is-wide" style={{ alignItems: "flex-start" }}>
      <span className="cs-tile">
        <Ban aria-hidden />
      </span>
      <div className="cs-copy">
        <span className="cs-copy-title">Excluded emails · {view.excluded.length}</span>
        <span className="cs-copy-detail">Kept out of the Space for everyone. Right-click any thread → Exclude from Space to add one.</span>
        {view.excluded.length > 0 ? (
          <div className="cs-excluded-list">
            {view.excluded.slice(0, 50).map((x) => {
              const mine = x.setBy === me;
              const by = view.members.find((m) => m.userId === x.setBy);
              return (
                <div key={`${x.keyType}:${x.key}:${x.setBy}`} className="cs-excluded-row">
                  <span className="cs-pill is-excluded">
                    <Ban aria-hidden />
                    Excluded
                  </span>
                  <span className="cs-excluded-label">{mine ? x.label || "Excluded email" : "Excluded email"}</span>
                  <span className="cs-meta sp-trunc">
                    {mine ? [x.sender, x.sentAt ? shortDay(x.sentAt, Date.now()) : null].filter(Boolean).join(" · ") : `by ${by ? firstName(by.name) : "a former member"}`}
                  </span>
                  <span className="sp-grow" />
                  {mine ? (
                    <button type="button" className="cs-link is-accent" disabled={busy} onClick={() => void sharedActions.restore(space, x.key)}>
                      Restore
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** CS6d: near-cap warning (top of Shared storage) at the alert threshold; eviction runs on its own. */
export function StorageWarning({ st }: { st: NonNullable<SharedView["storage"]> }) {
  const level = storageLevel(st);
  const pct = Math.round((st.bucket / st.budget) * 100);
  return (
    <div className="cs-warn-card" role="status">
      <div className="cs-warn-head">
        <AlertTriangle aria-hidden />
        <span className="sp-grow">
          Shared storage is {pct}% full · {storageBytes(st.bucket)} of {storageBytes(st.budget)}
        </span>
        <span className="cs-warn-state">{level === "evicting" ? "Evicting now" : "Nearing the cap"}</span>
      </div>
      <span className="cs-warn-body">
        z8l is removing the oldest unpinned attachments and bodies (older than 24 hours) until the bucket is back to {storageBytes(st.evictTarget)}. Pinned items stay protected, and subject, people and timeline stay searchable.
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="cs-meter is-warn">
          <span style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="cs-meta">0</span>
          <span className="sp-grow" />
          <span className="cs-meta" style={{ color: "var(--sp-text-2)" }}>
            Target {storageBytes(st.evictTarget)} · eviction starts at {storageBytes(st.evictTrigger)} · cap {storageBytes(st.budget)}
          </span>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="sp-btn is-neutral" onClick={() => document.querySelector(".cs-policies")?.scrollIntoView({ block: "center" })}>
          <Pin aria-hidden />
          Review pins
        </button>
        <button type="button" className="sp-btn is-ghost" onClick={() => document.querySelector("[data-cs-activity]")?.scrollIntoView({ block: "center" })}>
          View activity
        </button>
      </div>
    </div>
  );
}

export function SharedConfigureRail({ space, view, people, threads, mine }: { space: Space; view: SharedView; people: Record<string, Person>; threads: number; mine: number }) {
  const excludedByMe = view.excluded.filter((x) => x.setBy === view.me?.userId).length;
  const st = view.storage;
  const names = new Map(view.members.map((m) => [m.userId, m.name]));
  return (
    <aside className="sp-rail cs-rail" aria-label="Shared now">
      <RailSec title="Shared now" gap={8}>
        <Stat k="Members" v={view.members.length} />
        <Stat k="Threads" v={threads} />
        <Stat k="Messages" v={view.messageCount.toLocaleString("en-US")} />
        <Stat k="Stored here" v={storageBytes((st?.spaceHot ?? 0) + (st?.spacePinned ?? 0))} />
        <Stat k="Bucket, all Spaces" v={`${storageBytes(st?.bucket ?? 0).replace(/ GB$/, "")} / ${storageBytes(st?.budget ?? 10_000_000_000)}`} />
      </RailSec>
      <RailSec title="Your contribution" gap={8}>
        <Stat k="Threads" v={mine} />
        <Stat k="Excluded by you" v={excludedByMe} />
      </RailSec>
      <RailSec title="Activity" gap={10}>
        <div data-cs-activity="">
          {view.activity.slice(0, 8).map((a) => {
            const actor = view.members.find((m) => m.userId === a.actor);
            return (
              <div key={a.id} className="cs-activity">
                {actor ? (
                  <PersonAvatar email={actor.email} name={actor.name} people={people} size={16} />
                ) : (
                  <span className="cs-tile" style={{ width: 16, height: 16, borderRadius: 8 }}>
                    <Cloud aria-hidden style={{ width: 10, height: 10 }} />
                  </span>
                )}
                <div className="cs-copy" style={{ gap: 0 }}>
                  <span className="cs-activity-text">{activityText(a, view.members, view.invites, names)}</span>
                  <span className="cs-activity-when">{activityWhen(a.at)}</span>
                </div>
              </div>
            );
          })}
          {view.activity.length === 0 ? <span className="sp-t-hint sp-c3">Nothing yet.</span> : null}
        </div>
      </RailSec>
      <RailSec title="" gap={8}>
        <button type="button" className="cs-leave-btn" onClick={() => sharedActions.open({ kind: "leave", localId: space.id })}>
          <LogOut aria-hidden />
          Leave this Space
        </button>
        <span className="sp-t-hint sp-c3">Threads only you shared leave with you. Threads teammates also shared stay.</span>
      </RailSec>
    </aside>
  );
}

function Stat({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="cs-rail-row">
      <span>{k}</span>
      <b>{v}</b>
    </div>
  );
}

function activityWhen(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Today, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
