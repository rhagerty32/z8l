/**
 * Collaborative Spaces modals (Figma 311:295172): CS2 invite, CS3 join / share consent (and its loading
 * state), CS5b Add to Space, CS5c Exclude from Space, CS6b Leave, CS6c last member leaving.
 * Loaded on first open, so startup parses none of it.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AtSign,
  Ban,
  Building2,
  Check,
  ChevronDown,
  Globe,
  HardDrive,
  Info,
  LogOut,
  Mail,
  Send,
  Shield,
  Quote,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { Conversation, Person } from "../../types";
import { useAppSelector } from "../../store";
import { useAppPrefs } from "../../appPrefs";
import { rankedPeople } from "../../recipientRank";
import type { Space, SpaceThumb } from "../../spaces/spaceTypes";
import { getSpacesState, spaceSource, useSpaces } from "../../spaces/spacesStore";
import { matchSpace } from "../../spaces/spaceMatch";
import { sanitizeRules } from "../../spaces/spaceRules";
import { firstName, nameFromEmail, storageBytes, type SharedView } from "../../spaces/sharedModel";
import { myOrgDomain, pendingInvites, sharedActions, sharedView, useShared } from "../../spaces/sharedStore";
import type { SharedThreadPlanWire } from "../../desktopApi";
import { PersonAvatar, SpaceThumbView, Spinner } from "./spaceUi";
import "./spaces.css";
import "./shared.css";

const DAY = 86_400_000;

export function SharedModalHost() {
  const modal = useShared((s) => s.modal);
  const spaces = useSpaces((s) => s.spaces);
  useShared((s) => s.snapshot);
  if (!modal) return null;
  const local = "localId" in modal ? (spaces.find((s) => s.id === modal.localId) ?? null) : null;
  const close = () => sharedActions.open(null);
  let body: ReactNode = null;
  if (modal.kind === "invite" && local) body = local.shared ? <InviteModal key={`invite:${modal.localId}`} local={local} view={sharedView(local.shared.spaceId)} onClose={close} /> : <JoinModal key={`create:${modal.localId}`} mode="create" local={local} onClose={close} />;
  else if (modal.kind === "join") body = <JoinModal key={`join:${modal.inviteId}`} mode="join" inviteId={modal.inviteId} onClose={close} />;
  else if (modal.kind === "add" && local) body = <AddModal key={`add:${modal.localId}:${modal.threadId}`} local={local} threadId={modal.threadId} onClose={close} />;
  else if (modal.kind === "exclude" && local) body = <ExcludeModal key={`exclude:${modal.localId}:${modal.threadId}`} local={local} threadId={modal.threadId} onClose={close} />;
  else if (modal.kind === "leave" && local) body = <LeaveModal key={`leave:${modal.localId}`} local={local} view={sharedView(local.shared?.spaceId)} onClose={close} />;
  if (!body) return null;
  return createPortal(
    <div
      className="cs-layer cs-overlay"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      {body}
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------------------------------

function Modal({
  width,
  label,
  space,
  thumb,
  kicker,
  title,
  subtitle,
  onClose,
  children,
  foot,
}: {
  width: number;
  label: string;
  space: { name: string };
  thumb: SpaceThumb;
  kicker: string;
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  foot: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div ref={ref} className="cs-modal" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} style={{ width }}>
      <div className="cs-modal-scroll">
        <header className="cs-modal-head">
          <SpaceThumbView space={space} thumb={thumb} size="lg" />
          <div className="cs-modal-heading">
            <span className="cs-kicker">{kicker}</span>
            <h2 className="cs-title">{title}</h2>
            {subtitle ? <span className="cs-subtitle">{subtitle}</span> : null}
          </div>
          <button type="button" className="sp-iconbtn" aria-label="Close" onClick={onClose}>
            <X aria-hidden />
          </button>
        </header>
        {children}
      </div>
      <footer className="cs-modal-foot">{foot}</footer>
    </div>
  );
}

function Point({ icon, title, detail, children }: { icon: ReactNode; title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="cs-point">
      <span className="cs-tile">{icon}</span>
      <div className="cs-copy">
        <span className="cs-copy-title">{title}</span>
        {detail ? <span className="cs-copy-detail">{detail}</span> : null}
        {children}
      </div>
    </div>
  );
}

function Notice({ busy }: { busy?: boolean }) {
  const notice = useShared((s) => s.notice);
  if (!notice || busy) return null;
  return <span className="cs-error" role="alert">{notice}</span>;
}

function thumbOf(space: Pick<Space, "thumb"> | null, domains: string[]): SpaceThumb {
  if (space) return space.thumb;
  return domains[0] ? { kind: "domain", domain: domains[0] } : { kind: "monogram", color: "green" };
}

function dayLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const age = now - ms;
  if (age < 6 * DAY && age >= 0) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function invitedLabel(ms: number, outside: boolean, domain: string, now = Date.now()): string {
  const when = now - ms < 120_000 ? "Invited just now" : new Date(ms).toDateString() === new Date(now).toDateString() ? "invited today" : `Invited ${new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  return outside ? `${when} · outside ${domain}` : when;
}

// ---------------------------------------------------------------------------------------------------
// CS2 · Invite members
// ---------------------------------------------------------------------------------------------------

function InviteModal({ local, view, onClose }: { local: Space; view: SharedView | null; onClose: () => void }) {
  const people = useAppSelector((s) => s.people);
  const teamEmails = useAppPrefs().teamEmails;
  const busy = useShared((s) => s.busy);
  const [email, setEmail] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);
  const [menuBox, setMenuBox] = useState<{ left: number; width: number; maxHeight: number; top?: number; bottom?: number } | null>(null);
  const domain = view?.orgDomain || local.shared?.orgDomain || myOrgDomain() || "";
  const isOwner = view?.me?.role === "owner";
  const memberEmails = new Set((view?.members ?? []).map((m) => m.email.toLowerCase()));
  const invitedEmails = new Set((view?.invites ?? []).map((i) => i.email.toLowerCase()));
  const me = view?.me?.email.toLowerCase() ?? "";
  const team = teamEmails
    .map((address) => address.toLowerCase())
    .filter((address) => address && address !== me)
    .map((address) => ({ email: address, name: people[address]?.name || nameFromEmail(address) }));
  const toInvite = team.filter((person) => !memberEmails.has(person.email) && !invitedEmails.has(person.email));
  const nameOfEmail = (e: string) => people[e.toLowerCase()]?.name || nameFromEmail(e);
  const peopleList = useMemo(() => Object.values(people), [people]);
  const matches = useMemo(() => (email.trim() ? rankedPeople(email, peopleList, new Set(me ? [me] : [])) : []), [email, peopleList, me]);
  const showMatches = searchOpen && matches.length > 0;
  useLayoutEffect(() => {
    if (!showMatches) return;
    const place = () => {
      const el = searchRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const gap = 4;
      const edge = 12;
      const below = window.innerHeight - rect.bottom - gap - edge;
      const above = rect.top - gap - edge;
      const openBelow = below >= 180 || below >= above;
      const maxHeight = Math.max(120, Math.min(280, openBelow ? below : above));
      setMenuBox({
        left: rect.left,
        width: rect.width,
        maxHeight,
        ...(openBelow ? { top: rect.bottom + gap } : { bottom: window.innerHeight - rect.top + gap }),
      });
    };
    place();
    const scroller = searchRef.current?.closest(".cs-modal-scroll");
    scroller?.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      scroller?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [showMatches, email]);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const sendAddress = async (address: string) => {
    const next = address.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next) || !view) return;
    const r = await sharedActions.invite(view.spaceId, [next]);
    if (r.ok) {
      setEmail("");
      setSearchOpen(false);
    }
  };
  const send = () => void sendAddress(email);
  const members = view?.members.length ?? 1;
  const pending = view?.invites.length ?? 0;
  return (
    <Modal
      width={580}
      label={`Invite people to ${local.name}`}
      space={local}
      thumb={local.thumb}
      kicker={`${local.name} · Shared Space`}
      title={`Invite people to ${local.name}`}
      subtitle="Invite-only. Members see the mail that matches this Space’s people and domains, nothing else."
      onClose={onClose}
      foot={
        <>
          <span className="cs-hint">Invites expire after 7 days. Only the owner can remove members.</span>
          <button type="button" className="sp-btn is-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <section className="cs-sec" style={{ paddingTop: 16, gap: 10 }}>
        <div className="cs-sec-head">
          <span className="cs-sec-title">Your team</span>
          <span className="sp-grow" />
          <span className="cs-hint">Settings · Team members</span>
        </div>
        <div className="cs-card">
          <div className="cs-row is-wide">
            <span className="cs-tile is-lg">
              <Building2 aria-hidden />
            </span>
            <div className="cs-copy">
              <span className="cs-copy-title">Invite all team members</span>
              <span className="cs-copy-detail">
                {toInvite.length > 0
                  ? listNames(toInvite.map((person) => person.name || person.email))
                  : team.length > 0
                    ? "Already invited."
                    : "Add people in Settings → Team members."}
              </span>
            </div>
            <button
              type="button"
              className="sp-btn is-primary"
              disabled={busy || !view || toInvite.length === 0}
              onClick={() => view && void sharedActions.invite(view.spaceId, toInvite.map((person) => person.email))}
            >
              <UserPlus aria-hidden />
              Invite all team members
            </button>
          </div>
        </div>
      </section>
      <section className="cs-sec is-tight">
        <div className="cs-sec-head">
          <span className="cs-sec-title">Invite by email</span>
          <span className="sp-grow" />
          <span className="cs-hint">Anyone with a Google account</span>
        </div>
        <div className="cs-email-row">
          <div className="cs-invite-search" ref={searchRef}>
            <label className="cs-input">
              <Mail aria-hidden />
              <input
                value={email}
                placeholder="Search people you’ve emailed"
                aria-label="Email to invite"
                aria-expanded={showMatches}
                aria-autocomplete="list"
                onChange={(e) => {
                  setEmail(e.target.value);
                  setHighlight(0);
                  setSearchOpen(true);
                }}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setSearchOpen(false)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" && matches.length) {
                    e.preventDefault();
                    setSearchOpen(true);
                    setHighlight((n) => (n + 1) % matches.length);
                  } else if (e.key === "ArrowUp" && matches.length) {
                    e.preventDefault();
                    setHighlight((n) => (n - 1 + matches.length) % matches.length);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const picked = searchOpen ? matches[highlight] : undefined;
                    if (picked) void sendAddress(picked.email);
                    else void send();
                  } else if (e.key === "Escape") {
                    setSearchOpen(false);
                  }
                }}
              />
            </label>
            {showMatches && menuBox
              ? createPortal(
                  <div
                    className="cs-layer cs-invite-results"
                    role="listbox"
                    aria-label="People you’ve emailed"
                    style={{ left: menuBox.left, width: menuBox.width, maxHeight: menuBox.maxHeight, top: menuBox.top, bottom: menuBox.bottom }}
                  >
                    {matches.map((person, index) => (
                      <button
                        key={person.email}
                        type="button"
                        role="option"
                        aria-selected={index === highlight}
                        className={index === highlight ? "cs-invite-hit is-active" : "cs-invite-hit"}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setHighlight(index)}
                        onClick={() => void sendAddress(person.email)}
                      >
                        <PersonAvatar email={person.email} name={person.name} people={people} size={22} />
                        <span className="cs-who">
                          <span className="cs-name sp-trunc">{person.name}</span>
                          <span className="cs-email sp-trunc">{person.email}</span>
                        </span>
                      </button>
                    ))}
                  </div>,
                  document.body,
                )
              : null}
          </div>
          <button type="button" className="sp-btn is-neutral" disabled={busy || !valid || !view} onClick={() => void send()}>
            <UserPlus aria-hidden />
            Send invite
          </button>
        </div>
        <div className="cs-notice">
          <Info aria-hidden />
          <span>z8l isn’t verified by Google yet. The first time an invitee signs in, Google shows a warning; they choose Advanced → Continue to z8l, once.</span>
        </div>
        <Notice busy={busy} />
      </section>
      <section className="cs-sec is-tight" style={{ paddingBottom: 16 }}>
        <div className="cs-sec-head">
          <span className="cs-sec-title">Members & invites</span>
          <span className="sp-grow" />
          <span className="cs-hint">
            {members} {members === 1 ? "member" : "members"}
            {pending ? ` · ${pending} pending` : ""}
          </span>
        </div>
        <div className="cs-card">
          {(view?.members ?? []).map((m) => (
            <div key={m.userId} className="cs-row">
              <PersonAvatar email={m.email} name={m.name} people={people} size={26} />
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
                  Shares {m.shares} {m.shares === 1 ? "thread" : "threads"}
                </span>
              </span>
            </div>
          ))}
          {(view?.invites ?? []).map((i) => (
            <div key={i.id} className="cs-row">
              {i.outside ? (
                <span className="cs-tile" style={{ width: 26, height: 26, borderRadius: 13 }}>
                  <AtSign aria-hidden style={{ width: 13, height: 13 }} />
                </span>
              ) : (
                <PersonAvatar email={i.email} people={people} size={26} />
              )}
              <div className="cs-who">
                <span className="cs-name sp-trunc">{i.outside ? i.email : nameOfEmail(i.email)}</span>
                <span className="cs-email sp-trunc">{i.outside ? invitedLabel(i.createdAt, true, domain) : `${i.email} · ${invitedLabel(i.createdAt, false, domain).replace(/^Invited/, "invited")}`}</span>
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
    </Modal>
  );
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length > 4) return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// ---------------------------------------------------------------------------------------------------
// CS3 · Join (or share) with the disclaimer, and its loading state
// ---------------------------------------------------------------------------------------------------

type PreviewRow = { id: string; sender: string; senderEmail: string; subject: string; at: number; messages: number };

/** My local threads an invite's rules would share. Not internal-only. Nothing leaves the Mac. */
function usePreview(rules: { domains: string[]; emails: string[]; exclusions: string[] } | null, orgDomain: string) {
  const [state, setState] = useState<{ rows: PreviewRow[]; done: boolean; found: number; progress: number }>({ rows: [], done: false, found: 0, progress: 0 });
  const key = JSON.stringify(rules);
  useEffect(() => {
    if (!rules) return;
    let cancelled = false;
    const source = spaceSource();
    const clean = sanitizeRules({ ...rules, keywordRules: [] });
    const convs = source.conversations;
    const rows: PreviewRow[] = [];
    let i = 0;
    const CHUNK = 400;
    const step = () => {
      if (cancelled) return;
      const chunk = convs.slice(i, i + CHUNK);
      const m = matchSpace({ rules: clean }, { ...source, conversations: chunk });
      for (const c of m.threads) {
        if (internalOnly(c, orgDomain, source.self)) continue;
        const from = (c.lastFrom || c.participantEmails[0] || "").toLowerCase();
        const p = source.people[from];
        rows.push({ id: c.id, sender: p?.name || nameFromEmail(from), senderEmail: from, subject: c.localTitle?.trim() || c.subject || "(no subject)", at: Date.parse(c.lastMessageAt), messages: c.messageCount ?? 1 });
      }
      i += CHUNK;
      const done = i >= convs.length;
      setState({ rows: [...rows].sort((a, b) => b.at - a.at), done, found: rows.reduce((n, r) => n + r.messages, 0), progress: convs.length ? Math.min(1, i / convs.length) : 1 });
      if (!done) setTimeout(step, 16);
    };
    // Let the loading frame paint first.
    const t = setTimeout(step, getSpacesState().preview ? 0 : 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [key, orgDomain]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

function internalOnly(c: Conversation, orgDomain: string, self: string[]): boolean {
  if (!orgDomain) return false;
  const me = new Set(self.map((s) => s.toLowerCase()));
  const others = c.participantEmails.map((e) => e.toLowerCase()).filter((e) => !me.has(e));
  return others.length > 0 && others.every((e) => e.endsWith(`@${orgDomain}`));
}

function JoinModal({ mode, inviteId, local, onClose }: { mode: "join" | "create"; inviteId?: string; local?: Space; onClose: () => void }) {
  const people = useAppSelector((s) => s.people);
  const busy = useShared((s) => s.busy);
  const forceLoading = useSpaces((s) => s.preview) && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("spaces") === "shared-join-loading";
  const invite = mode === "join" ? (pendingInvites().find((i) => i.id === inviteId) ?? null) : null;
  const rules = mode === "create" && local
    ? { domains: local.rules.domains, emails: local.rules.emails, exclusions: local.rules.exclusions }
    : invite?.rules ?? null;
  const orgDomain = invite?.org_domain || myOrgDomain() || "";
  const preview = usePreview(rules, orgDomain);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [all, setAll] = useState(false);
  const name = mode === "create" ? (local?.name ?? "") : (invite?.name ?? "Shared Space");
  const description = mode === "create" ? (local?.description ?? "") : (invite?.description ?? "");
  const inviter = invite?.inviter_name || nameFromEmail(invite?.inviter_email ?? "");
  const memberCount = invite?.member_count ?? 1;
  if (!rules) {
    return (
      <Modal
        width={440}
        label={invite ? `Join ${name}?` : "Invite unavailable"}
        space={{ name }}
        thumb={thumbOf(local ?? null, [])}
        kicker="Invite"
        title={invite ? `Join ${name}?` : "Invite unavailable"}
        subtitle={invite ? "z8l couldn’t load what this Space shares. You can decline it, or close this and try Review again." : "This invite is no longer available."}
        onClose={onClose}
        foot={
          <>
            <span className="sp-grow" />
            {invite ? (
              <button type="button" className="sp-btn is-neutral" disabled={busy} onClick={() => void sharedActions.decline(invite.id)}>
                Decline
              </button>
            ) : null}
            <button type="button" className="sp-btn is-primary" onClick={onClose}>
              Close
            </button>
          </>
        }
      >
        <section className="cs-sec">
          <span className="cs-hint">{invite ? "Nothing is shared until you join." : "It may have expired or already been answered."}</span>
        </section>
      </Modal>
    );
  }
  const thumb = thumbOf(local ?? null, rules.domains);
  const loading = forceLoading || !preview.done;
  const shownRows = all ? preview.rows : preview.rows.slice(0, 4);
  const kept = preview.rows.filter((r) => !excluded.has(r.id));
  const keptMessages = kept.reduce((n, r) => n + r.messages, 0);
  const moreMessages = preview.rows.slice(4).reduce((n, r) => n + r.messages, 0);
  const subtitle =
    mode === "create"
      ? `Invite your team at ${orgDomain || "your company"}. You choose who joins; each member opts in.`
      : `A shared Space for ${description.replace(/\.$/, "") || name}. ${memberCount} ${memberCount === 1 ? "member" : "members"}.`;
  const join = async () => {
    if (mode === "create" && local) {
      const id = await sharedActions.share(local, [...excluded]);
      if (id) sharedActions.open({ kind: "invite", localId: local.id });
    } else if (invite) {
      await sharedActions.accept(invite.id, invite.space_id, [...excluded]);
    }
  };
  const foot = (
    <>
      {loading ? <span className="sp-grow" /> : <span className="cs-hint">Teammates can’t unsee mail they’ve already opened. Your Gmail is never changed.</span>}
      <button type="button" className="sp-btn is-neutral" disabled={busy} onClick={() => (mode === "join" && invite ? void sharedActions.decline(invite.id) : onClose())}>
        {mode === "join" ? "Decline" : "Cancel"}
      </button>
      <button type="button" className="sp-btn is-primary" disabled={busy || loading} style={loading ? { opacity: 0.45 } : undefined} onClick={() => void join()}>
        {mode === "join" ? "Join Space" : "Share Space"}
      </button>
    </>
  );
  return (
    <Modal
      width={600}
      label={mode === "join" ? `Join ${name}?` : `Share ${name}?`}
      space={{ name }}
      thumb={thumb}
      kicker={mode === "join" ? `Invite from ${inviter}` : `${name} · Share with your team`}
      title={mode === "join" ? `Join ${name}?` : `Share ${name}?`}
      subtitle={subtitle}
      onClose={onClose}
      foot={foot}
    >
      {loading ? (
        <section className="cs-sec" style={{ gap: 10, paddingBottom: 16 }}>
          <div className="cs-sec-head">
            <span className="cs-sec-title">Preview from your inbox</span>
            <span className="sp-grow" />
            <span className="cs-hint">matching mail</span>
          </div>
          <div className="cs-card" style={{ gap: 0 }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div className="cs-row" style={{ minHeight: 44, padding: "12px 14px" }}>
                <Spinner />
                <span className="cs-copy-title sp-grow">Scanning your mail…</span>
                <span className="cs-meta">{preview.found} found so far</span>
              </div>
              <div style={{ padding: "0 14px 12px" }}>
                <div className="cs-meter is-thin">
                  <span style={{ width: `${Math.max(8, Math.round((forceLoading ? 0.42 : preview.progress) * 100))}%` }} />
                </div>
              </div>
            </div>
            {[
              [90, 210],
              [72, 250],
              [102, 190],
            ].map(([a, b], n) => (
              <div key={n} className="cs-row" style={{ minHeight: 41, padding: "10px 14px" }}>
                <span className="cs-skel is-face" />
                <span className="cs-skel" style={{ width: a }} />
                <span className="cs-skel" style={{ width: b, opacity: 0.7 }} />
                <span className="sp-grow" />
                <span className="cs-skel" style={{ width: 34 }} />
              </div>
            ))}
          </div>
          <span className="cs-hint">Nothing leaves your Mac while z8l counts. You’ll see every match, and can exclude any of them, before you join.</span>
        </section>
      ) : (
        <>
          <section className="cs-sec" style={{ gap: 12 }}>
            <div className="cs-sec-head">
              <span className="cs-sec-title">What a shared Space shares</span>
            </div>
            <div className="cs-points">
              <Point icon={<Globe aria-hidden />} title="Only messages with this Space’s people and domains">
                <div className="cs-rules">
                  {rules.domains.map((d) => (
                    <span key={d} className="cs-rule">
                      <Globe aria-hidden />@{d}
                    </span>
                  ))}
                  {rules.emails.map((e) => (
                    <span key={e} className="cs-rule">
                      <AtSign aria-hidden />
                      {e}
                    </span>
                  ))}
                </div>
              </Point>
              <Point
                icon={<ShieldCheck aria-hidden />}
                title="Never internal team mail or unrelated threads"
                detail={`A thread with only ${orgDomain || "your company’s"} people is never shared, even if it mentions ${name}. Bcc copies are never shared.`}
              />
              <Point icon={<Quote aria-hidden />} title="One message at a time, quoted replies stripped" detail="If a customer is added late, the earlier internal messages and any quoted text stay on your Mac." />
              <Point icon={<LogOut aria-hidden />} title="Exclude anything, leave anytime" detail="Exclude any email now or later. If you leave, mail only you shared leaves the Space with you." />
            </div>
          </section>
          <section className="cs-sec" style={{ paddingTop: 4, paddingBottom: 14 }}>
            <div className="cs-sec-head">
              <span className="cs-sec-title">Preview from your inbox</span>
              <span className="sp-grow" />
              <span className="cs-hint">
                {keptMessages} {keptMessages === 1 ? "message" : "messages"}
              </span>
            </div>
            <div className="cs-card" style={all ? { maxHeight: 280, overflowY: "auto" } : undefined}>
              {preview.rows.length === 0 ? (
                <div className="cs-row is-compact">
                  <span className="cs-prev-subject">Nothing in your mail matches yet. New matching mail is shared as it arrives.</span>
                </div>
              ) : null}
              {shownRows.map((r) => {
                const off = excluded.has(r.id);
                return (
                  <div key={r.id} className={off ? "cs-row is-compact is-off" : "cs-row is-compact"}>
                    <PersonAvatar email={r.senderEmail} name={r.sender} people={people} size={20} />
                    <span className="cs-prev-sender">{r.sender}</span>
                    <span className="cs-prev-subject">{r.subject}</span>
                    <span className="cs-meta">{dayLabel(r.at)}</span>
                    <button
                      type="button"
                      className="cs-link"
                      onClick={() =>
                        setExcluded((prev) => {
                          const next = new Set(prev);
                          if (next.has(r.id)) next.delete(r.id);
                          else next.add(r.id);
                          return next;
                        })
                      }
                    >
                      {off ? "Include" : "Exclude"}
                    </button>
                  </div>
                );
              })}
              {!all && preview.rows.length > 4 ? (
                <div className="cs-row is-compact">
                  <span className="cs-hint sp-grow" style={{ lineHeight: "17.4px" }}>
                    + {moreMessages} more {moreMessages === 1 ? "message" : "messages"}
                  </span>
                  <button type="button" className="cs-link is-accent" onClick={() => setAll(true)}>
                    Review all
                  </button>
                </div>
              ) : null}
            </div>
            <span className="cs-hint" style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 2px 0" }}>
              <Ban aria-hidden style={{ width: 12, height: 12 }} />
              Excluded emails stay hidden for everyone in the Space.
            </span>
            <Notice busy={busy} />
          </section>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------
// CS5b · Add to Space · CS5c · Exclude from Space
// ---------------------------------------------------------------------------------------------------

const REFUSAL_TEXT: Record<string, { line: string; right: string }> = {
  internal_only: { line: "Internal reply · only {domain} people", right: "Stays private" },
  bcc: { line: "You were Bcc’d", right: "Stays private" },
  draft: { line: "Draft or scheduled", right: "Stays private" },
  trash: { line: "In Trash or Spam", right: "Stays private" },
  window: { line: "Older than 90 days", right: "Stays private" },
  own: { line: "Only you are on it", right: "Stays private" },
  not_loaded: { line: "Not downloaded to this Mac yet", right: "Try again" },
  excluded: { line: "Excluded from this Space", right: "Stays out" },
};

function usePlan(local: Space, threadId: string) {
  const conv = useAppSelector((s) => s.conversations.find((c) => c.id === threadId) ?? null);
  const preview = useSpaces((s) => s.preview);
  const [plan, setPlan] = useState<SharedThreadPlanWire | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    if (preview) {
      setPlan(previewPlan(threadId));
      return;
    }
    void sharedActions.threadPlan(local, threadId, conv?.subject ?? "").then((p) => live && setPlan(p));
    return () => {
      live = false;
    };
  }, [local.id, threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  return { conv, plan };
}

/** UI preview: the plan the main process would return for the CS5b fixture thread. */
function previewPlan(threadId: string): SharedThreadPlanWire | null {
  const w = window as unknown as { __z8lSharedPlans?: Record<string, SharedThreadPlanWire> };
  return w.__z8lSharedPlans?.[threadId] ?? null;
}

function AddModal({ local, threadId, onClose }: { local: Space; threadId: string; onClose: () => void }) {
  const people = useAppSelector((s) => s.people);
  const self = useAppSelector((s) => s.account?.email ?? "");
  const busy = useShared((s) => s.busy);
  const view = sharedView(local.shared?.spaceId);
  const { conv, plan } = usePlan(local, threadId);
  const domain = view?.orgDomain || local.shared?.orgDomain || "";
  const subject = conv?.localTitle?.trim() || conv?.subject || "(no subject)";
  const messages = [...(plan?.messages ?? [])].reverse();
  const ok = messages.filter((m) => !m.refusal);
  const me = view?.me ? firstName(view.me.name) : "You";
  return (
    <Modal
      width={540}
      label={`Share to ${local.name}?`}
      space={local}
      thumb={local.thumb}
      kicker="Add to Space"
      title={`Share to ${local.name}?`}
      subtitle={`“${subject}” · these messages become visible to ${local.name}’s ${view?.members.length ?? 1} ${(view?.members.length ?? 1) === 1 ? "member" : "members"}.`}
      onClose={onClose}
      foot={
        <>
          <span className="sp-grow" />
          <button type="button" className="sp-btn is-neutral" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="sp-btn is-primary" disabled={busy || ok.length === 0} onClick={() => void sharedActions.addMessages(local, threadId, ok.map((m) => m.key))}>
            <Send size={14} strokeWidth={1.75} aria-hidden />
            Share to {local.name}
          </button>
        </>
      }
    >
      <section className="cs-sec" style={{ paddingBottom: 12 }}>
        <div className="cs-sec-head">
          <span className="cs-sec-title">Messages to share</span>
          <span className="sp-grow" />
          <span className="cs-hint">{plan ? `${ok.length} of ${messages.length}` : ""}</span>
        </div>
        <div className="cs-card">
          {plan === undefined ? (
            <div className="cs-row">
              <Spinner />
              <span className="cs-copy-detail">Checking each message on this Mac…</span>
            </div>
          ) : plan === null ? (
            <div className="cs-row">
              <span className="cs-copy-detail">This thread isn’t loaded on this Mac yet. Open it once, then try again.</span>
            </div>
          ) : (
            messages.map((m) => {
              const refused = m.refusal ? (REFUSAL_TEXT[m.refusal] ?? { line: "Not shareable", right: "Stays private" }) : null;
              const mine = m.from === self.toLowerCase();
              return (
                <div key={m.key} className="cs-row">
                  {refused ? <Shield className="cs-check is-private" aria-label="Stays private" /> : <Check className="cs-check" aria-label="Included" />}
                  <PersonAvatar email={m.from} name={m.fromName} people={people} size={20} />
                  <div className="cs-who">
                    <span className="cs-name sp-trunc" style={refused ? { color: "var(--sp-text-3)" } : undefined}>
                      {mine ? (m.fromName.startsWith("You") ? m.fromName : "You") : m.fromName}
                    </span>
                    <span className="cs-copy-detail sp-trunc" style={refused ? { color: "var(--sp-text-3)" } : undefined}>
                      {refused ? refused.line.replace("{domain}", domain) : m.snippet}
                    </span>
                  </div>
                  <span className="cs-meta">{refused ? refused.right : dayLabel(Date.parse(m.sentAt))}</span>
                </div>
              );
            })
          )}
        </div>
        <div className="cs-points" style={{ gap: 10, paddingTop: 6 }}>
          <Point icon={<Quote aria-hidden />} title="Quoted text is stripped" detail="Earlier messages quoted inside a reply are never shared along with it." />
          <Point icon={<Users aria-hidden />} title="Logged to Space activity" detail={`“${me} shared ${ok.length} ${ok.length === 1 ? "message" : "messages"}.” Teammates see the count, not the subject.`} />
        </div>
        <Notice busy={busy} />
      </section>
    </Modal>
  );
}

function ExcludeModal({ local, threadId, onClose }: { local: Space; threadId: string; onClose: () => void }) {
  const busy = useShared((s) => s.busy);
  const { conv, plan } = usePlan(local, threadId);
  const view = sharedView(local.shared?.spaceId);
  const subject = conv?.localTitle?.trim() || conv?.subject || "(no subject)";
  const shared = plan && view ? (view.threads.find((t) => t.rootKey === plan.rootKey)?.messages.length ?? 0) : 0;
  const last = plan?.messages[plan.messages.length - 1];
  return (
    <Modal
      width={480}
      label={`Exclude from ${local.name}?`}
      space={local}
      thumb={local.thumb}
      kicker={local.name}
      title={`Exclude from ${local.name}?`}
      subtitle={`“${subject}” · ${shared} shared ${shared === 1 ? "message" : "messages"}`}
      onClose={onClose}
      foot={
        <>
          <span className="sp-grow" />
          <button type="button" className="sp-btn is-neutral" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="sp-btn cs-btn-danger"
            disabled={busy || plan === undefined}
            onClick={() => void sharedActions.exclude(local, threadId, plan ?? null, subject, last?.fromName ?? "", last?.sentAt ?? new Date().toISOString())}
          >
            <Ban aria-hidden />
            Exclude
          </button>
        </>
      }
    >
      <section className="cs-sec" style={{ paddingBottom: 16 }}>
        <div className="cs-card">
          <div className="cs-row" style={{ padding: "10px 14px" }}>
            <Point icon={<Ban aria-hidden />} title="Removed for everyone in the Space" detail="Members won’t see it in Threads, Files, Timeline or search." />
          </div>
          <div className="cs-row" style={{ padding: "10px 14px" }}>
            <Point icon={<Mail aria-hidden />} title="Everyone’s own Gmail is untouched" detail="Nothing is deleted from anyone’s inbox." />
          </div>
          <div className="cs-row" style={{ padding: "10px 14px" }}>
            <Point icon={<RotateCcw aria-hidden />} title="Only you can restore it" detail="From Space Configure → Excluded emails." />
          </div>
        </div>
        <Notice busy={busy} />
      </section>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------
// CS6b · Leave · CS6c · Last member leaving
// ---------------------------------------------------------------------------------------------------

type LeavePreview = { threads_leave: number; threads_stay: number; messages_leave: number; pins_dropped: number; is_owner: boolean; is_last_member: boolean; space_bytes: number; pinned_bytes: number; space_threads: number };

function LeaveModal({ local, view, onClose }: { local: Space; view: SharedView | null; onClose: () => void }) {
  const people = useAppSelector((s) => s.people);
  const busy = useShared((s) => s.busy);
  const preview = useSpaces((s) => s.preview);
  const [info, setInfo] = useState<LeavePreview | null>(null);
  const others = (view?.members ?? []).filter((m) => !m.isMe);
  const sameOrg = others.filter((m) => !view?.orgDomain || m.email.toLowerCase().endsWith(`@${view.orgDomain}`));
  const [owner, setOwner] = useState<string>(sameOrg[0]?.userId ?? "");
  useEffect(() => {
    if (!view) return;
    if (preview) {
      const w = window as unknown as { __z8lLeavePreview?: LeavePreview };
      setInfo(w.__z8lLeavePreview ?? null);
      return;
    }
    void sharedActions.leavePreview(view.spaceId).then((r) => r && setInfo(r as unknown as LeavePreview));
  }, [view?.spaceId, preview]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!owner && sameOrg[0]) setOwner(sameOrg[0].userId);
  }, [sameOrg.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return null;
  const last = info ? info.is_last_member : others.length === 0;
  const isOwner = info ? info.is_owner : view.me?.role === "owner";
  const needOwner = isOwner && !last;
  const ownerPerson = sameOrg.find((m) => m.userId === owner) ?? null;
  const leave = () => void sharedActions.leave(local, needOwner ? owner || null : null);
  if (last) {
    const bytes = Number(info?.space_bytes ?? view.storage?.spaceHot ?? 0) + 0;
    const pinned = Number(info?.pinned_bytes ?? view.storage?.spacePinned ?? 0);
    const threads = Number(info?.space_threads ?? view.threads.length);
    return (
      <Modal
        width={480}
        label={`Leave and delete ${local.name}?`}
        space={local}
        thumb={local.thumb}
        kicker={local.name}
        title={`Leave and delete ${local.name}?`}
        subtitle="You’re the last member. Leaving deletes this Space for good."
        onClose={onClose}
        foot={
          <>
            <span className="sp-grow" />
            <button type="button" className="sp-btn is-neutral" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="sp-btn cs-btn-danger" disabled={busy} onClick={leave}>
              <Trash2 aria-hidden />
              Leave and delete
            </button>
          </>
        }
      >
        <section className="cs-sec" style={{ paddingBottom: 16 }}>
          <div className="cs-card">
            <div className="cs-row" style={{ padding: "10px 14px" }}>
              <Point icon={<Trash2 aria-hidden />} title="The Space is deleted" detail={`Rules, members, activity and ${threads} ${threads === 1 ? "thread" : "threads"} of shared history.`} />
            </div>
            <div className="cs-row" style={{ padding: "10px 14px" }}>
              <Point icon={<HardDrive aria-hidden />} title="Shared R2 blobs are purged" detail={`${storageBytes(bytes)} of bodies and files, including ${storageBytes(pinned)} pinned. This can’t be undone.`} />
            </div>
            <div className="cs-row" style={{ padding: "10px 14px" }}>
              <Point icon={<Mail aria-hidden />} title="Your Gmail isn’t touched" detail="Nothing is deleted from your inbox." />
            </div>
          </div>
          <Notice busy={busy} />
        </section>
      </Modal>
    );
  }
  const leaveN = Number(info?.threads_leave ?? 0);
  const stayN = Number(info?.threads_stay ?? 0);
  const msgs = Number(info?.messages_leave ?? 0);
  return (
    <Modal
      width={480}
      label={`Leave ${local.name}?`}
      space={local}
      thumb={local.thumb}
      kicker={local.name}
      title={`Leave ${local.name}?`}
      subtitle="You’ll stop sharing new mail with this Space immediately."
      onClose={onClose}
      foot={
        <>
          <span className="sp-grow" />
          <button type="button" className="sp-btn is-neutral" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="sp-btn cs-btn-danger" disabled={busy || (needOwner && !owner)} onClick={leave}>
            <LogOut aria-hidden />
            Leave Space
          </button>
        </>
      }
    >
      <section className="cs-sec" style={{ paddingBottom: 16, gap: 10 }}>
        <div className="cs-card">
          <div className="cs-row" style={{ padding: "10px 14px" }}>
            <Point
              icon={<X aria-hidden />}
              title={`${leaveN} ${leaveN === 1 ? "thread leaves" : "threads leave"} the Space`}
              detail={`Only you shared ${leaveN === 1 ? "it" : "them"} (${msgs} ${msgs === 1 ? "message" : "messages"}). Teammates lose access; pins on your mail are removed.`}
            />
          </div>
          <div className="cs-row" style={{ padding: "10px 14px" }}>
            <Point icon={<Users aria-hidden />} title={`${stayN} ${stayN === 1 ? "thread stays" : "threads stay"}`} detail="A teammate also shared them. Your copies of those messages are removed." />
          </div>
          <div className="cs-row" style={{ padding: "10px 14px" }}>
            <Point icon={<Mail aria-hidden />} title="Your Gmail isn’t touched" detail="Nothing is deleted from your inbox." />
          </div>
        </div>
        {needOwner ? (
          <>
            <div className="cs-notice is-warn">
              <Shield aria-hidden />
              <span>You’re the owner. Choose who takes over {local.name} before you leave.</span>
            </div>
            <label className="cs-select">
              <span className="cs-hint" style={{ flex: "none" }}>
                New owner
              </span>
              {ownerPerson ? <PersonAvatar email={ownerPerson.email} name={ownerPerson.name} people={people} size={18} /> : null}
              <span className="cs-copy-title sp-grow sp-trunc">{ownerPerson?.name ?? "Nobody eligible"}</span>
              <span className="cs-meta">Active @{view.orgDomain} members</span>
              <ChevronDown aria-hidden />
              <select value={owner} aria-label="New owner" onChange={(e) => setOwner(e.target.value)}>
                {sameOrg.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        <Notice busy={busy} />
      </section>
    </Modal>
  );
}

export type { Person };
