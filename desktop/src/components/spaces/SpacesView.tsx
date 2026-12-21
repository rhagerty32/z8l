import { calendarDayUrl, inviteRowTitle, joinDisplay } from "../../invites/inviteFormat";
import { presentEsignList } from "../../esign/parse";
import { EsignListStatus } from "../../esign/SignatureCard";
import { otpCodeForThread } from "../../../electron/otpNotice";
import { OtpCopy } from "../OtpCopy";
import { visibleAttachments } from "../../invites/inviteAttachments";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  AtSign,
  BellOff,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  ExternalLink,
  File,
  FileText,
  Globe,
  HardDrive,
  Info,
  Layers,
  Mail,
  MapPin,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Sparkles,
  Users,
  Video,
} from "lucide-react";
import type { Conversation, Message, Person } from "../../types";
import { actions, useAppPick, useAppSelector, userLabelsOn, type AppState } from "../../store";
import { useAppPrefs } from "../../appPrefs";
import { ThreadRowBody } from "../ThreadRowBody";
import { Avatar } from "../Avatar";
import { accountPerson, personForEmail, relativeListTime, snippet } from "../../format";
import { threadRowGeometry, type ThreadListSettings } from "../../threadListSettings";
import { selfEmailSet } from "../../person";
import { visibleThreadMessages } from "../../reactionRules";
import { labelSwatch } from "../../labelStorage";
import { useTilePreview } from "../AttachmentViews";
import { ThumbBody } from "../ThumbBody";
import { useSeen } from "../useSeen";
import { ThreadWorkspace } from "../ThreadWorkspace";
import type { Space, SpaceRules } from "../../spaces/spaceTypes";
import { SPACE_TABS } from "../../spaces/spaceTypes";
import { ensureSpaceHistory, getSpacesState, loadSpaces, spacesActions, useSpaces } from "../../spaces/spacesStore";
import { backFromSpaceThread, useSpaceThreadHistory } from "../../spaces/spaceThreadBack";
import { liveSpaces } from "../../spaces/spaceCloud";
import { matchSpace, selfSet } from "../../spaces/spaceMatch";
import { selfAddresses, spaceSource } from "../../spaces/spacesStore";
import { isValidDomain, rulesSummary } from "../../spaces/spaceRules";
import { ContextMenu, MenuDivider, MenuItem, contextMenuReturnTarget, placeAnchoredPopover } from "../ContextMenu";
import { ConversationActionsMenu } from "../ConversationActionsMenu";
import { RawMessageSheet, type RawSection } from "../Thread";
import { ThreadRenameField } from "../ThreadRenameField";
import { getRenameDialog, openRenameDialog, subscribeRenameDialog } from "../../renameDialog";
import { openThreadPicker } from "../../threadPicker";
import { eventMatchesShortcut } from "../../shortcuts";
import { buildStages, isBuilding } from "../../spaces/spaceBackfill";
import { groupTimeline, itemTime, jumpBuckets, type TimelineItem } from "../../spaces/spaceTimeline";
import { FILE_FILTERS, filterCounts, filterFiles, groupFilesByMonth, metadataBytes, typeLabel, type FileFilter, type SpaceFile } from "../../spaces/spaceFiles";
import { displayName, lastContactLabel } from "../../spaces/spacePeople";
import { PersonProfilePopover, profileAnchorRect } from "../PersonProfilePopover";
import { GroupHead, PersonAvatar, Prop, RailSec, SpaceThumbView, Spinner, formatBytes, personFor, shortDay } from "./spaceUi";
import { useSpaceData, type SpaceData } from "./useSpaceData";
import { SpaceConfigure } from "./SpaceConfigure";
import { FilterSelect, MemberStack, SharedPill, SharedReader, SharedThreadRow, ThreadOwners } from "./SharedParts";
import { pullShared, sharedActions, useShared, useSharedView } from "../../spaces/sharedStore";
import { mergeThreads, shareProgress, threadOwnerIds } from "../../spaces/sharedModel";
import { useThreadCensus } from "./useThreadCensus";
import { lazyView } from "../lazyView";
import "./spaces.css";

const AttachmentPreview = lazyView(() => import("../AttachmentPreview"), "AttachmentPreview");

function useShareProgress(spaceId: string | undefined) {
  const local = useShared((s) => (spaceId ? s.localSync[spaceId] : undefined));
  const view = useSharedView(spaceId ? { shared: { spaceId, role: "member", orgDomain: "" } } : null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  if (!spaceId) return null;
  return shareProgress(view?.members ?? [], local, now);
}

/** A spinner beside Configure while this Space is building or anyone is sharing mail. */
function ShareSyncIcon({ space, data }: { space: Space; data: SpaceData }) {
  const progress = useShareProgress(space.shared?.spaceId);
  const building = isBuilding(space.backfill);
  const calendar = useSpaces((s) => s.calendar);
  if (!progress && !building) return null;
  const { percent } = building ? buildStages(space, { granted: calendar.granted, done: false }) : { percent: 0 };
  const history = `Pulling older history from Gmail${data.calendarOn ? " and Calendar" : ""} · ${space.backfill.historyFound} threads found`;
  const label = [building ? `Building this Space, ${percent} percent` : "", progress?.text ?? ""].filter(Boolean).join(". ");
  return (
    <span className="sp-sync-icon" tabIndex={0} role="status" aria-label={label}>
      <Spinner />
      <span className="sp-sync-pop">
        {building ? (
          <span className="sp-sync-block">
            <span className="sp-sync-person-line">
              <span className="sp-t-chip-name">Building this Space</span>
              <span className="sp-t-count sp-c3">{percent}%</span>
            </span>
            <span className="sp-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <span style={{ width: `${percent}%` }} />
            </span>
            <span className="sp-t-count sp-c3">{history}</span>
          </span>
        ) : null}
        {progress ? (
          <span className="sp-sync-block">
            <span className="sp-t-label">Sharing mail</span>
            {progress.people.map((person) => {
              const pct = person.total > 0 ? Math.min(100, Math.round((person.done / person.total) * 100)) : 0;
              const name = person.isMe ? `${person.name} (you)` : person.name;
              return (
                <span key={`${person.name}:${person.isMe ? "me" : "them"}`} className="sp-sync-block">
                  <span className="sp-sync-person-line">
                    <span className="sp-t-chip-name sp-trunc">{name}</span>
                    <span className="sp-t-count sp-c3">{pct}%</span>
                  </span>
                  <span className="sp-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={name}>
                    <span style={{ width: `${pct}%` }} />
                  </span>
                </span>
              );
            })}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** One Space, in place of the thread list and reader. The spaces themselves live in the sidebar. */
export function SpacesView() {
  const all = useSpaces((s) => s.spaces);
  const spaces = useMemo(() => liveSpaces(all), [all]);
  const selectedId = useSpaces((s) => s.selectedId);
  const tab = useSpaces((s) => s.tab);
  const configuring = useSpaces((s) => s.configuring);
  const loaded = useSpaces((s) => s.loaded);
  const space = spaces.find((s) => s.id === selectedId) ?? null;
  const data = useSpaceData(space);
  const [threadQuery, setThreadQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const loopReturn = useSpaces((s) => s.loopReturn);
  const selectedThread = useAppSelector((s) => s.selectedID);
  useSpaceThreadHistory(loopReturn, selectedThread);
  useEffect(() => {
    void loadSpaces();
  }, []);
  const sharedId = space?.shared?.spaceId ?? "";
  useEffect(() => {
    if (!sharedId) return;
    void pullShared();
    const timer = window.setInterval(() => void pullShared(), 1000);
    return () => window.clearInterval(timer);
  }, [sharedId]);
  useEffect(() => {
    setThreadQuery("");
    setPicked(new Set());
  }, [selectedId]);

  return (
    <div className="spaces-root">
      <section className="sp-well sp-pane" aria-label={space ? space.name : "Spaces"}>
        {!loaded ? null : !space || !data ? (
          <NoSpace hasSpaces={spaces.length > 0} />
        ) : (
          <>
            <SpaceTopBar
              space={space}
              data={data}
              selected={tab === "overview" ? picked.size : 0}
              onClear={() => setPicked(new Set())}
              onDone={() => {
                const chosen = [...data.loops.youOwe, ...data.loops.theyOwe].filter((loop) => picked.has(loop.conversationID));
                spacesActions.closeLoops(space.id, chosen.map((loop) => ({ id: loop.conversationID, at: loop.since })));
                setPicked(new Set());
              }}
            />
            {tab === "configure" || configuring ? (
              <SpaceConfigure space={space} data={data} />
            ) : tab === "overview" ? (
              <SpaceOverview space={space} data={data} picked={picked} setPicked={setPicked} onTopic={(t) => { setThreadQuery(t); spacesActions.setTab("threads"); }} />
            ) : tab === "threads" ? (
              <SpaceThreads space={space} data={data} query={threadQuery} onQuery={setThreadQuery} />
            ) : tab === "timeline" ? (
              <SpaceTimeline space={space} data={data} />
            ) : tab === "files" ? (
              <SpaceFiles space={space} data={data} />
            ) : (
              <SpacePeople space={space} data={data} />
            )}
          </>
        )}
      </section>
    </div>
  );
}

function NoSpace({ hasSpaces }: { hasSpaces: boolean }) {
  return (
    <div className="sp-empty">
      <Layers size={22} strokeWidth={1.5} aria-hidden />
      <span className="sp-t-section" style={{ color: "var(--sp-text)" }}>{hasSpaces ? "Pick a Space" : "No Spaces yet"}</span>
      <span className="sp-t-hint">A Space groups one company, client or project: its people, threads, meetings and files.</span>
      {hasSpaces ? null : (
        <button type="button" className="sp-btn is-primary" style={{ marginTop: 8 }} onClick={() => spacesActions.create()}>
          <Plus aria-hidden />
          New Space
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------------------------------

function SpaceTopBar({ space, data, selected, onClear, onDone }: { space: Space; data: SpaceData; selected: number; onClear: () => void; onDone: () => void }) {
  const tab = useSpaces((s) => s.tab);
  const shared = useSharedView(space);
  const census = useThreadCensus(space, data);
  const people = useAppSelector((s) => s.people);
  const counts: Record<string, number | null> = {
    overview: null,
    threads: census.total || null,
    timeline: null,
    files: data.files.length || null,
    people: data.roster.members.length || null,
  };
  const loopReturn = useSpaces((s) => s.loopReturn);
  return (
    <header className="sp-topbar">
      {loopReturn ? (
        <button type="button" className="sp-iconbtn" aria-label="Back" title="Back" onClick={() => backFromSpaceThread()}>
          <ArrowLeft aria-hidden />
        </button>
      ) : null}
      <nav className="sp-crumbs" aria-label="Breadcrumb">
        <span className="sp-t-tab sp-c3">Spaces</span>
        <ChevronRight aria-hidden />
        <SpaceThumbView space={space} thumb={space.thumb} size="md" />
        <span className="sp-t-tab-active sp-trunc" style={{ maxWidth: 200 }}>{space.name}</span>
        {shared ? <SharedPill count={shared.members.length} title={`Shared with ${shared.members.length} ${shared.members.length === 1 ? "member" : "members"}`} /> : null}
      </nav>
      <div className="sp-tabs" role="tablist">
        {SPACE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "sp-tab is-active sp-t-tab-active" : "sp-tab sp-t-tab"}
            onClick={() => spacesActions.setTab(t.id)}
          >
            {t.label}
            {counts[t.id] ? <span className="sp-t-list-count">{counts[t.id]}</span> : null}
          </button>
        ))}
        <ShareSyncIcon space={space} data={data} />
      </div>
      <span className="sp-grow" />
      {selected ? (
        <>
          <span className="sp-t-notice">{selected} selected</span>
          <button type="button" className="sp-btn is-ghost" onClick={onClear}>
            Clear
          </button>
          <button type="button" className="sp-btn is-primary" onClick={onDone}>
            Mark done
          </button>
        </>
      ) : (
        <>
          <MemberStack view={shared} people={people} />
        </>
      )}
    </header>
  );
}

function SpaceIntro({ space, detail, compact }: { space: Space; detail?: string; compact?: boolean }) {
  const [draft, setDraft] = useState(space.description);
  const syncedDraft = useRef(space.description);
  useEffect(() => {
    if (draft === syncedDraft.current) setDraft(space.description);
    syncedDraft.current = space.description;
  }, [space.id, space.description]);
  return (
    <div className="sp-intro" style={compact ? { paddingBottom: 12 } : undefined}>
      <div className="sp-intro-row">
        <SpaceThumbView space={space} thumb={space.thumb} size="lg" />
        <h1 className="sp-t-title sp-trunc" style={{ margin: 0 }}>{space.name}</h1>
      </div>
      {detail ? (
        <p className="sp-t-settings-row sp-c2" style={{ margin: 0 }}>{detail}</p>
      ) : (
        <textarea
          className="sp-desc-input sp-t-settings-row"
          rows={1}
          maxLength={400}
          value={draft}
          placeholder="Add a one-line description"
          aria-label="Space description"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft !== space.description && spacesActions.describe(space.id, draft)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Overview (S1/S2) and the building state (S7a)
// ---------------------------------------------------------------------------------------------------

function openThread(id: string, fromLoops = false) {
  actions().selectConversation(id);
  if (fromLoops) spacesActions.openLoop();
  else spacesActions.setTab("threads");
}

function useOwnerMarks(space: Space, people: SpaceData["people"]) {
  const shared = useSharedView(space);
  const roots = useShared((s) => (shared ? (s.reports[shared.spaceId]?.roots ?? EMPTY_ROOTS) : EMPTY_ROOTS));
  const byRoot = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const thread of shared?.threads ?? []) map.set(thread.rootKey, thread.sources);
    return map;
  }, [shared]);
  return (conversationId: string | undefined) => {
    if (!shared || !conversationId) return null;
    const ids = threadOwnerIds(byRoot.get(roots[conversationId] ?? ""), shared.me?.userId ?? null, true);
    if (ids.length === 0) return null;
    return <ThreadOwners ids={ids} view={shared} people={people} />;
  };
}

function SpaceOverview({ space, data, picked, setPicked, onTopic }: { space: Space; data: SpaceData; picked: Set<string>; setPicked: (next: Set<string>) => void; onTopic: (topic: string) => void }) {
  const building = isBuilding(space.backfill);
  const ownerMarks = useOwnerMarks(space, data.people);
  const anchor = useRef<string | null>(null);
  useEffect(() => {
    anchor.current = null;
  }, [space.id]);
  const order = useMemo(() => [...data.loops.youOwe, ...data.loops.theyOwe].map((loop) => loop.conversationID), [data.loops]);
  const tl = useAppPrefs().threadList;
  const mail = useAppPick(["account", "google", "gmailLabels"] as const);
  const pick = (id: string, shift: boolean) => {
    const next = new Set(picked);
    const from = anchor.current;
    if (shift && from) {
      const a = order.indexOf(from);
      const b = order.indexOf(id);
      if (a >= 0 && b >= 0) {
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        for (let i = start; i <= end; i++) next.add(order[i]);
        anchor.current = id;
        setPicked(next);
        return;
      }
    }
    if (next.has(id)) next.delete(id);
    else next.add(id);
    anchor.current = id;
    setPicked(next);
  };
  const menuState = useAppPick(["conversations", "messages", "account", "google"] as const);
  const rename = useSyncExternalStore(subscribeRenameDialog, getRenameDialog, getRenameDialog);
  const renamingId = rename?.surface === "list" ? rename.id : null;
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  const [threadRaw, setThreadRaw] = useState<{ id: string; section: RawSection; returnTo: HTMLElement | null } | null>(null);
  const openRowMenu = (id: string, x: number, y: number, returnTo: HTMLElement | null) => {
    setMenu({ id, x, y, returnTo });
  };
  const recent = useMemo(() => {
    const upcoming = data.timeline.filter((i) => i.kind === "upcoming").sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 1);
    const past = data.timeline.filter((i) => i.kind !== "upcoming").slice(0, upcoming.length ? 4 : 5);
    return [...upcoming, ...past];
  }, [data.timeline]);
  const menuConversation = menu ? data.match.threads.find((thread) => thread.id === menu.id) ?? null : null;
  const markDone = () => {
    if (!menu) return;
    const ids = picked.has(menu.id) ? [...picked] : [menu.id];
    const items = [...data.loops.youOwe, ...data.loops.theyOwe]
      .filter((loop) => ids.includes(loop.conversationID))
      .map((loop) => ({ id: loop.conversationID, at: loop.since }));
    if (items.length) spacesActions.closeLoops(space.id, items);
    if (picked.has(menu.id)) setPicked(new Set([...picked].filter((id) => !ids.includes(id))));
    setMenu(null);
  };
  const rawConversation = threadRaw ? data.match.threads.find((thread) => thread.id === threadRaw.id) ?? null : null;
  return (
    <>
    <div className="sp-content">
      <div className="sp-main">
        <SpaceIntro
          space={space}
          compact={building}
          detail={building ? `New Space · ${rulesSummaryShort(space)}. The logo shows once the domain’s icon is fetched.` : undefined}
        />
        {building ? (
          <BuildingMain space={space} data={data} ownerMarks={ownerMarks} />
        ) : (
          <>
            <div className="sp-group">
              <GroupHead
                icon={<Clock aria-hidden />}
                title="Recent activity"
                hint={
                  <button type="button" className="sp-group-link sp-t-notice-action" onClick={() => spacesActions.setTab("timeline")}>
                    Open timeline
                  </button>
                }
              >
                {recent.length ? recent.map((item) => <TimelineRow key={item.id} item={item} now={data.now} people={data.people} owners={item.kind === "email" ? ownerMarks(item.conversationID) : null} />) : <div className="sp-group-empty sp-t-hint">No mail matches this Space yet. Add a domain or email in Configure.</div>}
              </GroupHead>
            </div>
            <div className="sp-group">
              <GroupHead icon={<ArrowUpRight aria-hidden />} warn title="You owe them" count={data.loops.youOwe.length} hint="Newest first">
                {data.loops.youOwe.length ? data.loops.youOwe.map((loop) => <LoopRow key={loop.conversationID} loop={loop} data={data} tl={tl} mail={mail} picked={picked.has(loop.conversationID)} renaming={renamingId === loop.conversationID} menuOpen={menu?.id === loop.conversationID} onPick={(shift) => pick(loop.conversationID, shift)} onMenu={openRowMenu} marks={ownerMarks(loop.conversationID)} />) : <div className="sp-group-empty sp-t-hint">Nothing waiting on you.</div>}
              </GroupHead>
            </div>
            <div className="sp-group">
              <GroupHead icon={<ArrowDownLeft aria-hidden />} title="They owe you" count={data.loops.theyOwe.length} hint="Newest first">
                {data.loops.theyOwe.length ? data.loops.theyOwe.map((loop) => <LoopRow key={loop.conversationID} loop={loop} data={data} tl={tl} mail={mail} picked={picked.has(loop.conversationID)} renaming={renamingId === loop.conversationID} menuOpen={menu?.id === loop.conversationID} onPick={(shift) => pick(loop.conversationID, shift)} onMenu={openRowMenu} marks={ownerMarks(loop.conversationID)} />) : <div className="sp-group-empty sp-t-hint">Nobody owes you a reply.</div>}
              </GroupHead>
            </div>
          </>
        )}
      </div>
      <aside className="sp-rail" aria-label="Properties">
        {building ? <BuildingRail space={space} data={data} /> : <OverviewRail space={space} data={data} onTopic={onTopic} />}
      </aside>
    </div>
    {menu && menuConversation ? (
      <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={() => setMenu(null)}>
        <MenuItem icon={<Mail size={14} strokeWidth={1.75} />} onClick={() => { setMenu(null); openThread(menu.id, true); }}>
          Open thread
        </MenuItem>
        <MenuItem icon={<Check size={14} strokeWidth={2} />} onClick={markDone}>
          Mark as done
        </MenuItem>
        <MenuDivider />
        <ConversationActionsMenu
          state={menuState}
          conversation={menuConversation}
          onClose={() => setMenu(null)}
          onRename={() => openRenameDialog(menu.id, menu.returnTo)}
          onOpenPicker={(kind) => {
            if (menu.returnTo) openThreadPicker(kind, menu.id, menu.returnTo);
          }}
          onViewRaw={(section) => setThreadRaw({ id: menu.id, section, returnTo: menu.returnTo })}
          restore={menu.returnTo}
        />
      </ContextMenu>
    ) : null}
    {threadRaw && rawConversation ? (
      <RawMessageSheet
        state={{ people: data.people }}
        conversation={rawConversation}
        messages={data.messages[threadRaw.id] ?? []}
        section={threadRaw.section}
        focusKey={threadRaw.section}
        returnFocus={threadRaw.returnTo}
        onSection={(section) => setThreadRaw((prev) => (prev ? { ...prev, section } : prev))}
        onClose={() => setThreadRaw(null)}
      />
    ) : null}
    </>
  );
}

function rulesSummaryShort(space: Space): string {
  const first = space.rules.domains[0] ? `@${space.rules.domains[0]}` : space.rules.emails[0];
  return first ?? rulesSummary(space.rules);
}

function LoopRow({
  loop,
  data,
  tl,
  mail,
  picked,
  renaming,
  menuOpen,
  onPick,
  onMenu,
  marks,
}: {
  loop: SpaceData["loops"]["youOwe"][number];
  data: SpaceData;
  tl: ThreadListSettings;
  mail: Pick<AppState, "account" | "google" | "gmailLabels">;
  picked: boolean;
  renaming: boolean;
  menuOpen: boolean;
  onPick: (shift: boolean) => void;
  onMenu: (id: string, x: number, y: number, returnTo: HTMLElement | null) => void;
  marks?: ReactNode;
}) {
  const conv = data.match.threads.find((thread) => thread.id === loop.conversationID);
  if (!conv) return null;
  const openMenu = (x: number, y: number, returnTo: HTMLElement | null) => onMenu(loop.conversationID, x, y, returnTo);
  return (
    <SpaceMailRow
      conv={conv}
      data={data}
      tl={tl}
      mail={mail}
      picked={picked}
      menuOpen={menuOpen}
      renaming={renaming}
      onClick={(e) => {
        if (e.shiftKey) {
          e.preventDefault();
          onPick(true);
          return;
        }
        openThread(loop.conversationID, true);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, contextMenuReturnTarget(e.currentTarget));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") openThread(loop.conversationID, true);
        if (e.key === "ContextMenu" || eventMatchesShortcut(e, "openContextMenu")) {
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          openMenu(box.left + 16, box.bottom - 8, e.currentTarget instanceof HTMLElement ? e.currentTarget : null);
        }
      }}
      marks={marks}
      check={
        <button
          type="button"
          className={picked ? "sp-check is-on" : "sp-check"}
          role="checkbox"
          aria-checked={picked}
          aria-label={picked ? "Deselect" : "Select"}
          onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
          onClick={(e) => { e.stopPropagation(); onPick(e.shiftKey); }}
        >
          {picked ? <Check strokeWidth={2.5} /> : null}
        </button>
      }
    />
  );
}

function SpaceMailRow({
  conv,
  data,
  tl,
  mail,
  picked,
  selected,
  menuOpen,
  renaming,
  check,
  more,
  marks,
  onClick,
  onKeyDown,
  onContextMenu,
}: {
  conv: Conversation;
  data: SpaceData;
  tl: ThreadListSettings;
  mail: Pick<AppState, "account" | "google" | "gmailLabels">;
  picked?: boolean;
  selected?: boolean;
  menuOpen?: boolean;
  renaming?: boolean;
  check?: ReactNode;
  more?: ReactNode;
  marks?: ReactNode;
  onClick: (e: ReactMouseEvent) => void;
  onKeyDown?: (e: ReactKeyboardEvent) => void;
  onContextMenu?: (e: ReactMouseEvent<HTMLDivElement>) => void;
}) {
  const messages = data.messages[conv.id] ?? [];
  const loaded = messages.length > 0;
  const rawPreview = loaded ? snippet(messages) : (conv.preview ?? "");
  const esignList = presentEsignList({
    subject: conv.subject,
    preview: rawPreview,
    localTitle: conv.localTitle,
    messages: loaded ? messages : undefined,
    stored: conv.esign,
  });
  const preview = esignList?.preview ?? rawPreview;
  const otpCode = esignList ? null : otpCodeForThread(conv.subject, loaded ? messages : undefined, rawPreview);
  const subject = conv.invite ? inviteRowTitle(conv) : esignList?.title || conv.localTitle?.trim() || conv.subject.trim();
  const detail = subject || preview || "(no subject)";
  const faces = loopFaces(conv, data.people, mail.account, mail.google?.email);
  const geo = threadRowGeometry(tl, false);
  const avatarSize = ([20, 22, 28] as const)[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1];
  const face = tl.avatars ? (faces[0] ?? null) : null;
  const attachCount = loaded ? messages.reduce((count, message) => count + visibleAttachments(message).length, 0) : (conv.attachmentCount ?? 0);
  const messageCount = loaded ? visibleThreadMessages(messages).length : (conv.messageCount ?? 0);
  const labels = userLabelsOn(conv, mail.gmailLabels);
  return (
    <div
      className={["conv-row", "tl-row", check ? "sp-loop-row" : "", picked ? "is-checked" : "", selected ? "is-selected" : "", menuOpen ? "is-actions-open" : "", conv.unread ? "is-unread" : ""].filter(Boolean).join(" ")}
      data-conversation-id={conv.id}
      data-tl-density={tl.density}
      data-tl-unread={tl.unread}
      style={{ "--conv-row-height": `${geo.height}px`, "--tl-pad": `${geo.pad}px`, "--tl-first-lh": `${geo.firstLine}px` } as CSSProperties}
      role="button"
      tabIndex={0}
      onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
    >
      {check ?? (conv.unread ? <span className="unread-dot" /> : <span className="unread-dot is-off" />)}
      <ThreadRowBody
        tl={tl}
        wide={false}
        sender={loopSender(faces)}
        senderMarks={marks}
        subject={renaming ? <ThreadRenameField id={conv.id} value={conv.localTitle?.trim() || conv.subject.trim() || detail} wellClassName="conv-rename-well" /> : detail}
        subjectEmpty={!renaming && (!detail || detail === "(no subject)")}
        preview={esignList ? <EsignListStatus mark={esignList.mark} /> : otpCode ? <OtpCopy code={otpCode} size="list" /> : preview}
        hasPreview={Boolean(esignList) || Boolean(otpCode) || (Boolean(preview) && preview !== detail)}
        invite={conv.invite}
        time={relativeListTime(conv.lastMessageAt)}
        attachCount={attachCount}
        messageCount={messageCount}
        labels={labels.length ? <LoopLabels labels={labels} /> : undefined}
        avatar={face ? <Avatar person={face} size={avatarSize} /> : null}
        more={more}
      />
    </div>
  );
}

function loopFaces(conv: Conversation, people: Record<string, Person>, account: AppState["account"], googleEmail: string | undefined): Person[] {
  const self = selfEmailSet(account, googleEmail);
  const others = conv.participantEmails
    .filter((email) => !self.has(email.toLowerCase()))
    .map((email) => personForEmail(people, email))
    .filter((person): person is Person => Boolean(person));
  if (others.length) return others;
  if (!account) return [];
  return [personForEmail(people, account.email, accountPerson(account)) ?? accountPerson(account)];
}

function loopSender(people: Person[]): string {
  if (!people.length) return "You";
  const first = (person: Person) => person.name.split(/\s+/)[0] || person.name;
  if (people.length === 1) return people[0].name;
  if (people.length === 2) return `${first(people[0])}, ${first(people[1])}`;
  return `${first(people[0])}, ${first(people[1])} +${people.length - 2}`;
}

function LoopLabels({ labels }: { labels: ReturnType<typeof userLabelsOn> }) {
  const shown = labels.slice(0, 3);
  const extra = labels.length - shown.length;
  return (
    <span className="conv-labels" aria-label={labels.map((label) => label.name).join(", ")}>
      {shown.map((label) => (
        <span key={label.id} className="conv-label" title={label.name}>
          <span className="conv-label-dot" style={{ background: labelSwatch(label) }} />
        </span>
      ))}
      {extra > 0 ? <span className="conv-count">+{extra}</span> : null}
    </span>
  );
}

const KIND_ICON = { email: Mail, meeting: Video, upcoming: Video, note: Sparkles } as const;

function TimelineRow({ item, now, people, clock, owners }: { item: TimelineItem; now: number; people: Record<string, Person>; clock?: boolean; owners?: ReactNode }) {
  const Icon = KIND_ICON[item.kind];
  const tagKind = item.kind === "note" ? "is-note" : item.kind === "email" ? "" : `is-${item.kind}`;
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const meeting = item.meeting;
  return (
    <>
      <button
        type="button"
        className="sp-tl"
        ref={btnRef}
        aria-expanded={meeting ? open : undefined}
        aria-haspopup={meeting ? "dialog" : undefined}
        onClick={() => {
          if (meeting) setOpen((value) => !value);
          else if (item.conversationID) openThread(item.conversationID);
        }}
      >
        <span className={`sp-tile is-${item.kind}`} aria-hidden>
          <Icon />
        </span>
        <span className="sp-tl-body">
          <span className="sp-tl-top">
            <span className="sp-t-row-title sp-trunc">{item.title}</span>
            {owners}
            <span className="sp-grow" />
            {item.tag ? <span className={`sp-tag sp-t-palette-chip ${tagKind}`}>{item.tag}</span> : null}
            <span className="sp-t-row-time sp-c3">{clock && item.kind !== "upcoming" ? new Date(item.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : itemTime(item.at, now, item.kind)}</span>
          </span>
          {item.meta ? <span className="sp-t-row-subject sp-c2 sp-trunc">{item.meta}</span> : null}
          {item.snippet ? <span className="sp-t-row-subject sp-c3 sp-trunc">{item.snippet}</span> : null}
        </span>
      </button>
      {open && meeting ? (
        <EventPopover
          item={item}
          people={people}
          anchor={btnRef.current}
          onClose={() => setOpen(false)}
          onOpenThread={
            item.conversationID
              ? () => {
                  setOpen(false);
                  openThread(item.conversationID!);
                }
              : undefined
          }
        />
      ) : null}
    </>
  );
}

function eventWhen(item: TimelineItem): string {
  const start = new Date(item.at);
  const day = start.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  if (item.meeting?.allDay) return `${day} · All day`;
  const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (!item.meeting?.end) return `${day} · ${clock(start)}`;
  return `${day} · ${clock(start)} – ${clock(new Date(item.meeting.end))}`;
}

function EventPopover({
  item,
  people,
  anchor,
  onClose,
  onOpenThread,
}: {
  item: TimelineItem;
  people: Record<string, Person>;
  anchor: HTMLElement | null;
  onClose: () => void;
  onOpenThread?: () => void;
}) {
  const meeting = item.meeting!;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [placed, setPlaced] = useState(false);
  const guests = meeting.attendees.map((email) => displayName(email, people));
  const shown = guests.slice(0, 8);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const source = anchor.closest(".spaces-root");
    if (source) {
      const style = getComputedStyle(source);
      for (const name of ["--sp-bg-elev", "--sp-text", "--sp-text-2", "--sp-text-3", "--sp-border", "--sp-hover", "--sp-accent"]) {
        el.style.setProperty(name, style.getPropertyValue(name));
      }
    }
    const box = el.getBoundingClientRect();
    setPos(placeAnchoredPopover(anchor.getBoundingClientRect(), box.width, box.height, "start"));
    setPlaced(true);
  }, [anchor, item]);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && (ref.current?.contains(node) || anchor?.contains(node))) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);
  const where = meeting.location;
  return createPortal(
    <div
      ref={ref}
      className="sp-event-pop"
      role="dialog"
      aria-label={item.title}
      style={{ left: pos.left, top: pos.top, visibility: placed ? "visible" : "hidden" }}
    >
      <div className="sp-event-title">{item.title}</div>
      <div className="sp-event-line">
        <Clock aria-hidden />
        <span>{eventWhen(item)}{meeting.canceled ? " · Canceled" : ""}</span>
      </div>
      {where ? (
        <div className="sp-event-line">
          <MapPin aria-hidden />
          <span>{where}</span>
        </div>
      ) : null}
      {meeting.joinUrl ? (
        <a className="sp-event-line" href={meeting.joinUrl} target="_blank" rel="noreferrer noopener">
          <Video aria-hidden />
          <span className="sp-trunc">{joinDisplay(meeting.joinUrl)}</span>
        </a>
      ) : null}
      {shown.length ? (
        <div className="sp-event-line">
          <Users aria-hidden />
          <span>{shown.join(", ")}{guests.length > shown.length ? ` +${guests.length - shown.length}` : ""}</span>
        </div>
      ) : null}
      {meeting.description ? <p className="sp-event-note">{meeting.description}</p> : null}
      <div className="sp-event-actions">
        {onOpenThread ? (
          <button type="button" className="sp-event-action" onClick={onOpenThread}>
            Open the thread
          </button>
        ) : null}
        <a className="sp-event-action" href={calendarDayUrl(Date.parse(item.at))} target="_blank" rel="noreferrer noopener">
          Open in Calendar
          <ExternalLink aria-hidden />
        </a>
      </div>
    </div>,
    document.body,
  );
}

function nextMeeting(data: SpaceData): string | null {
  const next = data.match.meetings.filter((e) => Date.parse(e.start) > data.now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  const fromInvite = data.timeline.filter((i) => i.kind === "upcoming").sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  const at = next?.start ?? fromInvite?.at;
  if (!at) return null;
  const d = new Date(at);
  return `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

function domainSite(domain: string): string | null {
  return isValidDomain(domain) ? `https://${domain}` : null;
}

function MatchedBy({ rules }: { rules: SpaceRules }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const summary = rulesSummary(rules);
  if (!rules.domains.length) return <>{summary}</>;
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={open ? "sp-prop-link is-on" : "sp-prop-link"}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="sp-trunc">{summary}</span>
        <ChevronDown size={12} strokeWidth={1.75} aria-hidden />
      </button>
      {open ? <DomainPopover domains={rules.domains} anchor={btnRef.current} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DomainPopover({ domains, anchor, onClose }: { domains: string[]; anchor: HTMLElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [placed, setPlaced] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const source = anchor.closest(".spaces-root");
    if (source) {
      const style = getComputedStyle(source);
      for (const name of ["--sp-bg-elev", "--sp-text", "--sp-text-2", "--sp-border", "--sp-hover", "--sp-logo-border"]) {
        el.style.setProperty(name, style.getPropertyValue(name));
      }
    }
    const box = el.getBoundingClientRect();
    setPos(placeAnchoredPopover(anchor.getBoundingClientRect(), box.width, box.height, "start"));
    setPlaced(true);
  }, [anchor, domains]);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && (ref.current?.contains(node) || anchor?.contains(node))) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={ref}
      className="sp-domain-pop"
      role="dialog"
      aria-label="Domains"
      style={{ left: pos.left, top: pos.top, visibility: placed ? "visible" : "hidden" }}
    >
      {domains.map((domain) => {
        const href = domainSite(domain);
        const mark = <SpaceThumbView space={{ name: domain }} thumb={{ kind: "domain", domain }} />;
        return href ? (
          <a key={domain} className="sp-domain-row" href={href} target="_blank" rel="noreferrer noopener" onClick={onClose}>
            {mark}
            <span className="sp-trunc sp-grow">{domain}</span>
          </a>
        ) : (
          <span key={domain} className="sp-domain-row">
            {mark}
            <span className="sp-trunc sp-grow">{domain}</span>
          </span>
        );
      })}
    </div>,
    document.body,
  );
}

function OverviewRail({ space, data, onTopic }: { space: Space; data: SpaceData; onTopic: (topic: string) => void }) {
  const calendar = useSpaces((s) => s.calendar);
  const cloud = useSpaces((s) => s.cloud);
  const conversations = useAppSelector((s) => s.conversations);
  const loops = data.loops.youOwe.length + data.loops.theyOwe.length;
  const meeting = nextMeeting(data);
  const latest = data.match.threads[0] ?? null;
  const members = data.roster.members;
  const [note, setNote] = useState(space.note);
  const syncedNote = useRef(space.note);
  useEffect(() => {
    if (note === syncedNote.current) setNote(space.note);
    syncedNote.current = space.note;
  }, [space.id, space.note]);
  const synced = cloud.status !== "off";
  return (
    <>
      <RailSec title="Properties" gap={2}>
        <Prop k="Status" tone="dot">Active</Prop>
        <Prop k="Next meeting" icon={<Calendar aria-hidden />} tone={meeting ? undefined : "muted"}>
          {meeting ?? (calendar.granted ? "None scheduled" : "Connect Calendar")}
        </Prop>
        <Prop k="Open loops" icon={<Clock aria-hidden />} tone={data.loops.youOwe.length ? "warn" : undefined}>
          {loops ? `${loops} · ${data.loops.youOwe.length} on you` : "None"}
        </Prop>
        <Prop k="Matched by" icon={<Globe aria-hidden />}>
          <MatchedBy rules={space.rules} />
        </Prop>
        <Prop k="Last activity" icon={<Mail aria-hidden />}>
          {latest ? (
            <button
              type="button"
              className="sp-prop-link"
              title={latest.localTitle || latest.subject || "Open thread"}
              onClick={() => openThread(latest.id)}
            >
              {shortDay(Date.parse(latest.lastMessageAt), data.now)}
            </button>
          ) : (
            "—"
          )}
        </Prop>
        <Prop k="On this Mac" icon={<HardDrive aria-hidden />}>{formatBytes(metadataBytes(data.match.threads.length, data.files.length))}</Prop>
      </RailSec>
      <RailSec title="Members" hint={members.length}>
        {members.length ? (
          <button type="button" className="sp-members" title="People" onClick={() => spacesActions.setTab("people")}>
            <span className="sp-avstack">
              {members.slice(0, 5).map((m) => (
                <PersonAvatar key={m.email} email={m.email} name={m.name} people={data.people} size={22} />
              ))}
            </span>
            {members.length > 5 ? <span className="sp-t-count sp-c3">+{members.length - 5} more</span> : null}
          </button>
        ) : (
          <span className="sp-t-hint sp-c3">No one yet</span>
        )}
      </RailSec>
      <RailSec title="Topics" hint="Found on this Mac" hintIcon={<HardDrive aria-hidden />}>
        {data.topics.length ? (
          <div className="sp-topics">
            {data.topics.map((t) => (
              <button key={t.label} type="button" className="sp-topic" onClick={() => onTopic(t.label)}>
                <span className="sp-t-chip-name">{t.label}</span>
                <span className="sp-t-chip-meta sp-c3">{t.threads}</span>
              </button>
            ))}
          </div>
        ) : (
          <span className="sp-t-hint sp-c3">Topics appear once a few threads are in.</span>
        )}
      </RailSec>
      <RailSec
        title="Pinned"
        gap={0}
        action={
          <button type="button" className="sp-iconbtn" aria-label="Pin a thread" title="Pin a thread from the Threads tab" onClick={() => spacesActions.setTab("threads")}>
            <Plus aria-hidden />
          </button>
        }
      >
        {space.pins.length ? (
          space.pins.map((pin) => {
            const thread = pin.kind === "thread" ? conversations.find((c) => c.id === pin.id) : null;
            const label = pin.kind === "thread" ? (thread?.localTitle || thread?.subject || "Thread") : pin.name;
            return (
              <button key={`${pin.kind}:${pin.id}`} type="button" className="sp-pin" onClick={() => (pin.kind === "thread" ? openThread(pin.id) : spacesActions.setTab("files"))}>
                {pin.kind === "thread" ? <MessageSquare aria-hidden /> : <FileText aria-hidden />}
                <span className="sp-t-chip-name sp-trunc sp-grow">{label}</span>
                <span className="sp-t-count sp-c3">{pin.kind === "thread" ? "Thread" : typeLabel({ ext: pin.name.split(".").pop() ?? "" })}</span>
              </button>
            );
          })
        ) : (
          <span className="sp-t-hint sp-c3">Pin a thread or file from its tab.</span>
        )}
      </RailSec>
      <RailSec title="Space note" hint={synced ? "Synced to your account" : "Only on this Mac"} hintIcon={synced ? <Cloud aria-hidden /> : <HardDrive aria-hidden />}>
        <div className="sp-note-box">
          <textarea
            className="sp-t-note"
            value={note}
            placeholder="Private notes for this Space"
            aria-label="Space note"
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => note !== space.note && spacesActions.setNote(space.id, note)}
          />
          {space.noteEditedAt ? <span className="sp-t-count sp-c3">Edited {new Date(space.noteEditedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : null}
        </div>
      </RailSec>
    </>
  );
}

function BuildingMain({ space, data, ownerMarks }: { space: Space; data: SpaceData; ownerMarks: (id: string | undefined) => ReactNode }) {
  const emails = data.timeline.filter((i) => i.kind === "email");
  const local = emails.slice(0, 8);
  const older = emails.slice(8, 28);
  const olderRest = Math.max(0, emails.length - 28);
  const ms = space.backfill.localMs;
  useEffect(() => {
    ensureSpaceHistory(space.id);
  }, [space.id]);
  return (
    <>
      <div className="sp-group">
        <GroupHead icon={<HardDrive aria-hidden />} title="Already on this Mac" count={data.match.threads.length} hint={ms !== undefined ? `Shown in ${(Math.max(ms, 100) / 1000).toFixed(1)} s` : undefined}>
          {local.length ? local.map((item) => <TimelineRow key={item.id} item={item} now={data.now} people={data.people} owners={item.kind === "email" ? ownerMarks(item.conversationID) : null} />) : <div className="sp-group-empty sp-t-hint">Nothing in the local cache yet.</div>}
        </GroupHead>
      </div>
      <div className="sp-group">
        <GroupHead icon={<Cloud aria-hidden />} title="Older history" hint={`Streaming in from Gmail · ${space.backfill.historyFound} found so far`}>
          {older.length ? older.map((item) => <TimelineRow key={item.id} item={item} now={data.now} people={data.people} owners={item.kind === "email" ? ownerMarks(item.conversationID) : null} />) : <div className="sp-group-empty sp-t-hint">No older mail in the local cache yet.</div>}
          {olderRest > 0 ? <div className="sp-group-empty sp-t-hint">{olderRest} more threads are in the Threads tab.</div> : null}
        </GroupHead>
      </div>
    </>
  );
}

const STAGE_COPY = {
  local: "Local mail on this Mac",
  gmail: "Gmail history",
  calendar: "Google Calendar",
  topics: "On-device topics",
} as const;

function BuildingRail({ space, data }: { space: Space; data: SpaceData }) {
  const calendar = useSpaces((s) => s.calendar);
  const meeting = nextMeeting(data);
  const { stages, percent } = buildStages(space, { granted: calendar.granted, done: false });
  const detail = (id: keyof typeof STAGE_COPY): string => {
    if (id === "local") return `${space.backfill.localFound ?? data.match.threads.length} threads · ${data.roster.members.length} people · ${((space.backfill.localMs ?? 0) / 1000).toFixed(1)} s`;
    if (id === "gmail") return `${space.backfill.historyFound} threads found`;
    if (id === "calendar") return calendar.granted ? `${data.match.meetings.length} meetings matched` : "Not connected · uses invite emails";
    return "Starts when mail is in. Runs on this Mac.";
  };
  return (
    <>
      <RailSec title="Building this Space" hint={`${percent}%`} gap={12}>
        <div className="sp-progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percent}%` }} />
        </div>
        {stages.map((stage) => (
          <div key={stage.id} className="sp-stage">
            <span className="sp-stage-mark">{stage.state === "done" ? <CheckMark /> : stage.state === "run" ? <Spinner /> : <span className="sp-stage-wait" />}</span>
            <span className="sp-stage-copy">
              <span className={`sp-t-chip-name${stage.state === "wait" ? " sp-c3" : ""}`}>{STAGE_COPY[stage.id]}</span>
              <span className="sp-t-count sp-c3">{detail(stage.id)}</span>
            </span>
          </div>
        ))}
        <span className="sp-t-hint sp-c3">Runs at background priority, so new mail never waits. Safe to quit; it resumes where it left off.</span>
      </RailSec>
      <RailSec title="Properties" gap={2}>
        <Prop k="Status" tone="dot">Building</Prop>
        <Prop k="Matched by" icon={<Globe aria-hidden />}>{rulesSummaryShort(space)}</Prop>
        <Prop k="Created" icon={<Clock aria-hidden />}>{shortDay(space.createdAt, data.now)}</Prop>
        <Prop k="Next meeting" icon={<Calendar aria-hidden />} tone={meeting ? undefined : "muted"}>
          {meeting ?? (calendar.granted ? "None scheduled" : "Connect Calendar")}
        </Prop>
      </RailSec>
    </>
  );
}

function CheckMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------------
// Threads
// ---------------------------------------------------------------------------------------------------

function SpaceThreads({ space, data, query, onQuery }: { space: Space; data: SpaceData; query: string; onQuery: (q: string) => void }) {
  const selectedID = useAppSelector((s) => s.selectedID);
  const loopReturn = useSpaces((s) => s.loopReturn);
  const tl = useAppPrefs().threadList;
  const mail = useAppPick(["account", "google", "gmailLabels"] as const);
  const shared = useSharedView(space);
  const filter = useShared((s) => (shared ? (s.filters[shared.spaceId] ?? "everyone") : "everyone"));
  const roots = useShared((s) => (shared ? (s.reports[shared.spaceId]?.roots ?? EMPTY_ROOTS) : EMPTY_ROOTS));
  const openRoot = useShared((s) => (shared ? (s.openShared[shared.spaceId] ?? null) : null));
  const selfEmails = useMemo(() => new Set(selfAddresses()), [mail.account?.email]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = query.trim().toLowerCase();
  const threads = q ? data.match.threads.filter((t) => `${t.localTitle ?? ""} ${t.subject} ${t.preview ?? ""}`.toLowerCase().includes(q)) : data.match.threads;
  const merged = useMemo(() => {
    if (!shared) return null;
    const local = threads.map((c) => ({ id: c.id, lastAt: Date.parse(c.lastMessageAt) || 0, conv: c }));
    const items = mergeThreads(local, shared, roots, filter);
    return q ? items.filter((i) => i.kind === "local" || `${i.thread.subject} ${i.thread.messages.map((m) => `${m.fromName} ${m.snippet}`).join(" ")}`.toLowerCase().includes(q)) : items;
  }, [shared, threads, roots, filter, q]);
  const census = useThreadCensus(space, data);
  const total = census.total;
  const openShared = shared && openRoot ? (merged?.find((i) => i.kind === "shared" && i.thread.rootKey === openRoot) ?? null) : null;
  const inSpace = !openShared && selectedID ? data.match.threadIds.has(selectedID) : false;
  const row = (t: Conversation, marks?: ReactNode) => {
    const pinned = space.pins.some((p) => p.kind === "thread" && p.id === t.id);
    return (
      <SpaceMailRow
        key={t.id}
        conv={t}
        data={data}
        tl={tl}
        mail={mail}
        selected={!openShared && t.id === selectedID}
        onClick={() => {
          if (shared) sharedActions.openSharedThread(shared.spaceId, null);
          actions().selectConversation(t.id);
        }}
        onKeyDown={(e) => { if (e.key === "Enter") actions().selectConversation(t.id); }}
        marks={marks}
        more={
          <button
            type="button"
            className={pinned ? "conv-more is-on" : "conv-more"}
            aria-label={pinned ? "Unpin from Space" : "Pin to Space"}
            title={pinned ? "Unpin from Space" : "Pin to Space"}
            onClick={(e) => {
              e.stopPropagation();
              if (pinned) spacesActions.unpin(space.id, t.id);
              else spacesActions.pin(space.id, { kind: "thread", id: t.id });
            }}
          >
            <Pin size={12} aria-hidden />
          </button>
        }
      />
    );
  };
  return (
    <div className="sp-threads">
      <div className="sp-threads-list">
        <div className="sp-filters is-ruled" style={{ padding: "10px 16px", gap: 8 }}>
          <label className="sp-field" style={shared ? { flex: 1, minWidth: 0 } : { width: "100%" }}>
            <Search aria-hidden />
            <input value={query} placeholder={`Filter ${total} threads`} onChange={(e) => onQuery(e.target.value)} />
          </label>
          {shared ? <FilterSelect spaceId={shared.spaceId} value={filter} /> : null}
        </div>
        {merged && shared
          ? merged.map((item) =>
              item.kind === "local" ? (
                row(item.conversation.conv, shared.me ? <ThreadOwners ids={threadOwnerIds(item.shared?.sources, shared.me.userId, true)} view={shared} people={data.people} /> : null)
              ) : (
                <SharedThreadRow
                  key={item.id}
                  item={item}
                  view={shared}
                  people={data.people}
                  tl={tl}
                  selfEmails={selfEmails}
                  selected={openRoot === item.thread.rootKey}
                  onOpen={() => sharedActions.openSharedThread(shared.spaceId, item.thread.rootKey)}
                />
              ),
            )
          : threads.map(row)}
        {(merged ? merged.length : threads.length) === 0 ? <div className="sp-group-empty sp-t-hint">{q ? `No thread matches “${query}”.` : "No threads match this Space yet."}</div> : null}
      </div>
      <div className="sp-threads-reader">
        {loopReturn ? (
          <button type="button" className="sp-back" onClick={() => backFromSpaceThread()}>
            <ArrowLeft aria-hidden />
            Open loops
          </button>
        ) : null}
        {openShared && openShared.kind === "shared" && shared ? (
          <SharedReader space={space} view={shared} thread={openShared.thread} via={openShared.via} people={data.people} selfEmails={selfEmails} />
        ) : inSpace ? (
          <ThreadWorkspace />
        ) : (
          <div className="sp-empty">
            <Mail size={20} strokeWidth={1.5} aria-hidden />
            <span className="sp-t-hint">Pick a thread to read it here.</span>
          </div>
        )}
      </div>
    </div>
  );
}

const EMPTY_ROOTS: Record<string, string> = {};

// ---------------------------------------------------------------------------------------------------
// Timeline (S3)
// ---------------------------------------------------------------------------------------------------

type TimelineFilter = "all" | "email" | "meeting" | "note";

function SpaceTimeline({ data }: { space: Space; data: SpaceData }) {
  const calendar = useSpaces((s) => s.calendar);
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const counts = {
    email: data.timeline.filter((i) => i.kind === "email").length,
    meeting: data.timeline.filter((i) => i.kind === "meeting" || i.kind === "upcoming").length,
    note: data.timeline.filter((i) => i.kind === "note").length,
  };
  const items = filter === "all" ? data.timeline : data.timeline.filter((i) => (filter === "meeting" ? i.kind === "meeting" || i.kind === "upcoming" : i.kind === filter));
  const groups = groupTimeline(items, data.now, calendar.granted);
  const showBanner = !calendar.granted && !calendar.dismissed;
  const recaps = data.timeline.filter((i) => i.source === "read.ai").length;
  const gemini = data.timeline.filter((i) => i.source === "gemini").length;
  const meetings = data.timeline.filter((i) => i.source === "calendar").length;
  return (
    <div className="sp-content">
      <div className="sp-main">
        {showBanner || calendar.error ? (
          <div className="sp-banner-wrap">
            <div className="sp-banner" role="status">
              <span className="sp-tile" aria-hidden>
                <Calendar />
              </span>
              <span className="sp-banner-copy">
                <span className="sp-t-notice-strong">{calendar.error ? "Calendar access needs another look" : "Connect Google Calendar to show past & upcoming meetings here"}</span>
                <span className={calendar.error ? "sp-t-notice sp-error" : "sp-t-notice sp-c2"}>{calendar.error ?? "Adds calendar.events: your events, plus RSVP on invites. Gmail sync and local mail stay as they are."}</span>
              </span>
              <button type="button" className="sp-btn is-primary" disabled={calendar.pending} onClick={() => void spacesActions.grantCalendar()}>
                {calendar.pending ? "Waiting on Google…" : calendar.error ? "Try again" : "Grant Calendar access"}
              </button>
              {calendar.granted ? null : (
                <button type="button" className="sp-btn is-ghost" onClick={() => spacesActions.dismissCalendar()}>
                  Dismiss
                </button>
              )}
            </div>
          </div>
        ) : null}
        <div className="sp-filters">
          <div className="sp-chips" role="tablist">
            {(
              [
                ["all", "All"],
                ["email", `Emails ${counts.email}`],
                ["meeting", `Meetings ${counts.meeting}`],
                ["note", `Notes ${counts.note}`],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? "sp-chip is-on sp-t-palette-chip" : "sp-chip sp-t-palette-chip"} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          <span className="sp-grow" />
          <span className="sp-t-count sp-c3">Newest first</span>
        </div>
        {groups.map((group) => (
          <div key={group.key} className="sp-group">
            <GroupHead icon={group.key === "upcoming" ? <Calendar aria-hidden /> : <Clock aria-hidden />} title={group.label} count={group.items.length} hint={group.hint || undefined}>
              {group.items.map((item) => (
                // Day groups already say the date, so rows show the time.
                <TimelineRow key={item.id} item={item} now={data.now} people={data.people} clock={group.key !== "upcoming"} />
              ))}
            </GroupHead>
          </div>
        ))}
        {groups.length === 0 ? <div className="sp-group-empty sp-t-hint">Nothing here yet.</div> : null}
      </div>
      <aside className="sp-rail" aria-label="Timeline sources">
        <RailSec title="Sources" gap={2}>
          <Prop k="Gmail" icon={<Mail aria-hidden />}>{counts.email} {counts.email === 1 ? "email" : "emails"} · synced</Prop>
          <Prop k="Calendar" icon={<Calendar aria-hidden />} tone={calendar.granted ? undefined : "muted"}>{calendar.granted ? `${meetings} meetings` : "Not connected"}</Prop>
          <Prop k="Read.ai" icon={<Sparkles aria-hidden />} tone="note">{recaps} {recaps === 1 ? "recap" : "recaps"}</Prop>
          <Prop k="Gemini" icon={<Sparkles aria-hidden />} tone="note">{gemini} {gemini === 1 ? "note" : "notes"}</Prop>
        </RailSec>
        {calendar.granted ? null : (
          <RailSec title="Without Calendar" gap={10}>
            <div className="sp-point">
              <Info aria-hidden />
              <span className="sp-t-hint">Meetings come from invite emails, so declined or moved events can be out of date.</span>
            </div>
            <div className="sp-point">
              <Info aria-hidden />
              <span className="sp-t-hint">No next-call countdown or attendee list for meetings you were added to in Calendar.</span>
            </div>
            <button type="button" className="sp-btn is-neutral is-block" disabled={calendar.pending} onClick={() => void spacesActions.grantCalendar()}>
              <Calendar aria-hidden />
              Grant Calendar access
            </button>
          </RailSec>
        )}
        <RailSec title="Jump to" gap={2}>
          {jumpBuckets(data.timeline, data.now).map((b) => (
            <Prop key={b.label} k={b.label}>
              {b.count} items
            </Prop>
          ))}
        </RailSec>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// People (S4)
// ---------------------------------------------------------------------------------------------------

function SpacePeople({ space, data }: { space: Space; data: SpaceData }) {
  const { members, outsiders } = data.roster;
  const domains = space.rules.domains.map((d) => `@${d}`);
  const emails = space.rules.emails.length;
  const matchedBy = [domains.join(", ").replace(/, ([^,]*)$/, " and $1"), emails ? `${emails} email${emails === 1 ? "" : "s"}` : ""].filter(Boolean).join(domains.length > 1 && emails ? " and " : domains.length && emails ? " and " : "");
  const [profile, setProfile] = useState<{ person: Person; isSelf: boolean; anchor: DOMRect; returnFocus: HTMLElement | null } | null>(null);
  const openProfile = (email: string, name: string, opener: HTMLElement) => {
    setProfile({
      person: personFor(email, data.people, name),
      isSelf: selfAddresses().includes(email.toLowerCase()),
      anchor: profileAnchorRect(opener) ?? opener.getBoundingClientRect(),
      returnFocus: opener,
    });
  };
  return (
    <>
    <div className="sp-content">
      <div className="sp-main">
        <div className="sp-group" style={{ marginTop: 0 }}>
          <GroupHead icon={<Layers aria-hidden />} title="In this Space" count={members.length} hint={matchedBy ? `Matched by ${matchedBy}` : undefined}>
          <div className="sp-cols sp-t-count">
            <span className="sp-grow">Name</span>
            <span className="sp-col-rule">Matched by</span>
            <span className="sp-col-last">Last contact</span>
            <span className="sp-col-threads">Threads</span>
          </div>
          {members.map((m) => (
            <button key={m.email} type="button" className="sp-person" onClick={(e) => openProfile(m.email, m.name, e.currentTarget)}>
              <PersonAvatar email={m.email} name={m.name} people={data.people} size={24} />
              <span className="sp-person-who">
                <span className="sp-t-row-sender sp-trunc">{m.name}</span>
                <span className="sp-t-row-subject sp-c3 sp-trunc">{m.email}</span>
              </span>
              <span className="sp-col-rule">
                <span className="sp-rulechip">
                  {m.matchedBy.kind === "domain" ? <Globe aria-hidden /> : <AtSign aria-hidden />}
                  <span className="sp-t-chip-meta sp-trunc">{m.matchedBy.kind === "domain" ? `@${m.matchedBy.domain}` : "Email"}</span>
                </span>
              </span>
              <span className="sp-col-last sp-t-row-subject sp-c2">{lastContactLabel(m.lastContact, data.now)}</span>
              <span className="sp-col-threads sp-t-row-subject sp-c2">{m.threads} {m.threads === 1 ? "thread" : "threads"}</span>
            </button>
          ))}
          {members.length === 0 ? <div className="sp-group-empty sp-t-hint">Add a domain or email in Configure.</div> : null}
          </GroupHead>
        </div>
        <div className="sp-group">
          <GroupHead icon={<AtSign aria-hidden />} title="Also in threads" count={outsiders.length} hint="CC’d or looped in. Not part of the Space until you add them.">
          {outsiders.map((o) => (
            <div key={o.email} className="sp-person">
              <button type="button" className="sp-person-open" onClick={(e) => openProfile(o.email, o.name, e.currentTarget)}>
                <PersonAvatar email={o.email} name={o.name} people={data.people} size={24} />
                <span className="sp-person-who">
                  <span className="sp-t-row-sender sp-trunc">{o.name}</span>
                  <span className="sp-t-row-subject sp-c3 sp-trunc">{o.email}</span>
                </span>
              </button>
              <span className="sp-col-ctx sp-t-row-subject sp-c2 sp-trunc">
                In {o.threads} {o.threads === 1 ? "thread" : "threads"}
                {o.loopedInBy ? ` · CC’d by ${data.people[o.loopedInBy]?.name ?? o.loopedInBy}` : ""}
              </span>
              <button type="button" className="sp-btn is-neutral" onClick={() => spacesActions.addEmail(space.id, o.email)}>
                <Plus aria-hidden />
                Add to Space
              </button>
              <button type="button" className="sp-btn is-ghost" onClick={() => spacesActions.mute(space.id, o.email)}>
                <BellOff aria-hidden />
                Mute
              </button>
            </div>
          ))}
          {outsiders.length === 0 ? <div className="sp-group-empty sp-t-hint">No one else is on these threads.</div> : null}
          </GroupHead>
        </div>
        <div className="sp-foot-note">
          <Info aria-hidden />
          <span className="sp-t-hint">Add to Space adds that one email to Configure. Mute hides the person here without changing which threads are in the Space.</span>
        </div>
      </div>
    </div>
    {profile ? (
      <PersonProfilePopover
        person={profile.person}
        isSelf={profile.isSelf}
        anchor={profile.anchor}
        returnFocus={profile.returnFocus}
        onClose={() => setProfile(null)}
      />
    ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Files (S5)
// ---------------------------------------------------------------------------------------------------

function SpaceFiles({ space, data }: { space: Space; data: SpaceData }) {
  const [filter, setFilter] = useState<FileFilter>("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const counts = filterCounts(data.files);
  const files = filterFiles(data.files, filter, query);
  const months = groupFilesByMonth(files, data.now);
  const metaBytes = Math.max(1024, data.files.length * 420);
  return (
    <div className="sp-content">
      <div className="sp-main">
        <div className="sp-filters is-ruled">
          <label className="sp-field">
            <Search aria-hidden />
            <input value={query} placeholder={`Filter ${data.files.length} files`} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="sp-chips" role="tablist">
            {FILE_FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? "sp-chip is-on sp-t-palette-chip" : "sp-chip sp-t-palette-chip"} onClick={() => setFilter(f.id)}>
                {f.label} {counts[f.id]}
              </button>
            ))}
          </div>
          <span className="sp-grow" />
          <span className="sp-t-count sp-c3">Newest first</span>
          <div className="sp-seg" role="tablist" aria-label="View">
            <button type="button" className={view === "grid" ? "is-on" : ""} onClick={() => setView("grid")}>
              Grid
            </button>
            <button type="button" className={view === "list" ? "is-on" : ""} onClick={() => setView("list")}>
              List
            </button>
          </div>
        </div>
        <div className="sp-store-note">
          <HardDrive aria-hidden />
          <span className="sp-t-hint">
            Names, sizes and senders are saved on this Mac ({formatBytes(metaBytes)}). Files open from Gmail on click{space.offlineAttachments ? "; this Space keeps them offline" : ""}.
          </span>
        </div>
        {months.map((month) => (
          <div key={month.label} className="sp-group">
            <GroupHead icon={<File aria-hidden />} title={month.label} count={month.files.length}>
            {view === "grid" ? (
              <div className="sp-grid">
                {month.files.map((file) => (
                  <FileTile key={file.key} file={file} message={fileMessage(file, data.messages)} space={space} now={data.now} people={data.people} />
                ))}
              </div>
            ) : (
              <div className="sp-filelist">
                {month.files.map((file) => (
                  <FileButton key={file.key} file={file} message={fileMessage(file, data.messages)} layout="row" className="sp-filerow">
                    <span className="sp-t-tile-name sp-trunc sp-grow">{file.name}</span>
                    <span className="sp-t-tile-meta">{fileMeta(file, data.people, data.now)}</span>
                  </FileButton>
                ))}
              </div>
            )}
            </GroupHead>
          </div>
        ))}
        {files.length === 0 ? <div className="sp-group-empty sp-t-hint">{data.files.length ? "No file matches." : "No attachments in this Space yet."}</div> : null}
      </div>
    </div>
  );
}

function fileMeta(file: SpaceFile, _people: SpaceData["people"], now: number): string {
  const who = file.sender;
  const d = new Date(file.sentAt);
  const when = now - d.getTime() < 86_400_000 && d.toDateString() === new Date(now).toDateString() ? "Today" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${typeLabel(file)} · ${formatBytes(file.bytes)} · ${who} · ${when}`;
}

function fileMessage(file: SpaceFile, messages: SpaceData["messages"]) {
  return messages[file.conversationID]?.find((message) => message.id === file.messageID);
}

function FileThumb({ file, src, pdfWidth }: { file: SpaceFile; src: string | null; pdfWidth: number }) {
  const [ready, setReady] = useState(false);
  return (
    <span className={["sp-filethumb", ready ? "is-live" : "", !ready && file.kind === "pdf" ? "is-pdf" : ""].filter(Boolean).join(" ")} aria-hidden>
      <ThumbBody
        file={file.attachment}
        src={src}
        pdfWidth={pdfWidth}
        onReady={setReady}
        fallback={file.kind === "pdf" ? <i /> : <span>{typeLabel(file)}</span>}
      />
    </span>
  );
}

/** Click opens the file. The Space stays where it is. */
function FileButton({
  file,
  message,
  layout,
  className,
  onContextMenu,
  children,
}: {
  file: SpaceFile;
  message?: Message;
  layout: "tile" | "row";
  className: string;
  onContextMenu?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [ref, seen] = useSeen<HTMLButtonElement>();
  const { src } = useTilePreview(file.attachment, message, seen, 120);
  const thumb = <FileThumb file={file} src={src} pdfWidth={layout === "tile" ? 220 : 64} />;
  return (
    <>
      <button ref={ref} type="button" className={className} title={file.name} onClick={() => setOpen(true)} onContextMenu={onContextMenu}>
        {layout === "tile" ? <span className="sp-filetile-prev">{thumb}</span> : thumb}
        {children}
      </button>
      {open ? (
        <AttachmentPreview
          attachment={file.attachment}
          message={message}
          src={src}
          returnFocus={ref.current}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function FileTile({ file, message, space, now, people }: { file: SpaceFile; message?: Message; space: Space; now: number; people: SpaceData["people"] }) {
  const pinned = space.pins.some((p) => p.kind === "file" && p.id === file.key);
  return (
    <FileButton
      file={file}
      message={message}
      layout="tile"
      className="sp-filetile"
      onContextMenu={(e) => {
        e.preventDefault();
        if (pinned) spacesActions.unpin(space.id, file.key);
        else spacesActions.pin(space.id, { kind: "file", id: file.key, name: file.name });
      }}
    >
      <span className="sp-filetile-body">
        <span className="sp-t-tile-name sp-trunc">{file.name}</span>
        <span className="sp-t-tile-meta sp-trunc">{fileMeta(file, people, now)}</span>
      </span>
    </FileButton>
  );
}

/** Used by the Configure rail: matches recomputed for an in-progress edit. */
export function liveMatch(space: Space) {
  return matchSpace(space, { ...spaceSource(), self: [...selfSet(selfAddresses())] });
}

export { getSpacesState };
