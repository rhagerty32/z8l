import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  AtSign,
  BellOff,
  Calendar,
  ChevronRight,
  Clock,
  Cloud,
  Ellipsis,
  File,
  FileText,
  Globe,
  HardDrive,
  Info,
  Layers,
  Mail,
  MessageSquare,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Video,
} from "lucide-react";
import { actions, useAppSelector } from "../../store";
import { ThreadWorkspace } from "../ThreadWorkspace";
import type { Space } from "../../spaces/spaceTypes";
import { SPACE_TABS } from "../../spaces/spaceTypes";
import { getSpacesState, loadSpaces, spacesActions, useSpaces } from "../../spaces/spacesStore";
import { liveSpaces } from "../../spaces/spaceCloud";
import { matchSpace, selfSet } from "../../spaces/spaceMatch";
import { selfAddresses, spaceSource } from "../../spaces/spacesStore";
import { rulesSummary } from "../../spaces/spaceRules";
import { buildStages, isBuilding } from "../../spaces/spaceBackfill";
import { daysLabel } from "../../spaces/spaceLoops";
import { groupTimeline, itemTime, jumpBuckets, type TimelineItem } from "../../spaces/spaceTimeline";
import { FILE_FILTERS, filterCounts, filterFiles, groupFilesByMonth, metadataBytes, typeLabel, type FileFilter, type SpaceFile } from "../../spaces/spaceFiles";
import { lastContactLabel } from "../../spaces/spacePeople";
import { GroupHead, PersonAvatar, Prop, RailSec, SpaceThumbView, Spinner, formatBytes, shortDay } from "./spaceUi";
import { useSpaceData, type SpaceData } from "./useSpaceData";
import { SpaceConfigure } from "./SpaceConfigure";
import "./spaces.css";

/** Spaces: the list pane and one Space's pane, in place of the thread list and reader. */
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
  useEffect(() => {
    void loadSpaces();
  }, []);
  useEffect(() => setThreadQuery(""), [selectedId]);

  return (
    <div className="spaces-root">
      <SpacesList spaces={spaces} selectedId={space?.id ?? null} />
      <section className="sp-well sp-pane" aria-label={space ? space.name : "Spaces"}>
        {!loaded ? null : !space || !data ? (
          <NoSpace hasSpaces={spaces.length > 0} />
        ) : configuring ? (
          <SpaceConfigure space={space} data={data} />
        ) : (
          <>
            <SpaceTopBar space={space} data={data} />
            {tab === "overview" ? (
              <SpaceOverview space={space} data={data} onTopic={(t) => { setThreadQuery(t); spacesActions.setTab("threads"); }} />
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
// List
// ---------------------------------------------------------------------------------------------------

function SpacesList({ spaces, selectedId }: { spaces: Space[]; selectedId: string | null }) {
  const query = useSpaces((s) => s.listQuery);
  const searchOpen = useSpaces((s) => s.listSearchOpen);
  const conversations = useAppSelector((s) => s.conversations);
  const messages = useAppSelector((s) => s.messages);
  // One cheap pass per Space for the badge and the last-activity line.
  const meta = useMemo(() => {
    const source = spaceSource();
    const out = new Map<string, { unread: number; last: number | null }>();
    for (const space of spaces) {
      const match = matchSpace(space, source);
      out.set(space.id, {
        unread: match.threads.filter((t) => t.unread).length,
        last: match.threads[0] ? Date.parse(match.threads[0].lastMessageAt) : null,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaces, conversations, messages]);
  const q = query.trim().toLowerCase();
  const shown = q ? spaces.filter((s) => s.name.toLowerCase().includes(q) || s.rules.domains.some((d) => d.includes(q))) : spaces;
  const now = Date.now();
  return (
    <aside className="sp-well sp-list" aria-label="Spaces">
      <div className="sp-list-head">
        <span className="sp-t-list-title">Spaces</span>
        <span className="sp-t-list-count">{spaces.length}</span>
        <span className="sp-grow" />
        <button type="button" className={searchOpen ? "sp-iconbtn is-on" : "sp-iconbtn"} aria-label="Search Spaces" title="Search Spaces" onClick={() => spacesActions.toggleListSearch()}>
          <Search aria-hidden />
        </button>
        <button type="button" className="sp-iconbtn" aria-label="New Space" title="New Space" onClick={() => spacesActions.create()}>
          <Plus aria-hidden />
        </button>
      </div>
      {searchOpen ? (
        <input
          className="sp-list-search"
          autoFocus
          placeholder="Find a Space"
          value={query}
          onChange={(e) => spacesActions.setListQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") spacesActions.toggleListSearch(false);
          }}
        />
      ) : null}
      <div className="sp-list-rows" role="listbox" aria-label="Spaces">
        {shown.map((space) => {
          const m = meta.get(space.id);
          const building = isBuilding(space.backfill);
          const selected = space.id === selectedId;
          const unread = m?.unread ?? 0;
          return (
            <button
              key={space.id}
              type="button"
              role="option"
              aria-selected={selected}
              className={selected ? "sp-list-row is-selected" : "sp-list-row"}
              onClick={() => spacesActions.select(space.id)}
            >
              <SpaceThumbView space={space} thumb={space.thumb} />
              <span className={`sp-grow sp-trunc ${unread || selected ? "sp-t-sidebar-row-active" : "sp-t-sidebar-row"}`}>{space.name}</span>
              {building ? (
                <span className="sp-building-tag sp-t-row-time">
                  <Spinner />
                  Building
                </span>
              ) : unread ? (
                <span className="sp-badge sp-t-sidebar-count">{unread}</span>
              ) : m?.last ? (
                <span className="sp-meta sp-t-row-time">{listTime(m.last, now)}</span>
              ) : null}
            </button>
          );
        })}
        {shown.length === 0 && spaces.length > 0 ? <div className="sp-list-empty sp-t-hint">No Space matches “{query}”.</div> : null}
      </div>
      <div className="sp-list-foot">
        <button type="button" className="sp-btn is-neutral is-block" onClick={() => spacesActions.create()}>
          <Plus aria-hidden />
          New Space
        </button>
        <span className="sp-t-count">Group mail by people and domains</span>
      </div>
    </aside>
  );
}

function listTime(ms: number, now: number): string {
  const d = new Date(ms);
  if (d.toDateString() === new Date(now).toDateString()) return "Today";
  if (now - ms < 6 * 86_400_000) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ---------------------------------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------------------------------

function SpaceTopBar({ space, data }: { space: Space; data: SpaceData }) {
  const tab = useSpaces((s) => s.tab);
  const counts: Record<string, number | null> = {
    overview: null,
    threads: data.match.threads.length || null,
    timeline: null,
    files: data.files.length || null,
    people: data.roster.members.length || null,
  };
  return (
    <header className="sp-topbar">
      <nav className="sp-crumbs" aria-label="Breadcrumb">
        <span className="sp-t-tab sp-c3">Spaces</span>
        <ChevronRight aria-hidden />
        <SpaceThumbView space={space} thumb={space.thumb} size="md" />
        <span className="sp-t-tab-active sp-trunc" style={{ maxWidth: 200 }}>{space.name}</span>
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
      </div>
      <span className="sp-grow" />
      <button type="button" className="sp-btn is-neutral" onClick={() => spacesActions.configure(true)}>
        <SlidersHorizontal aria-hidden />
        Configure
      </button>
      <button type="button" className="sp-iconbtn" aria-label="Space actions" title="Configure" onClick={() => spacesActions.configure(true)}>
        <Ellipsis aria-hidden />
      </button>
    </header>
  );
}

function SpaceIntro({ space, detail, compact }: { space: Space; detail?: string; compact?: boolean }) {
  const [draft, setDraft] = useState(space.description);
  useEffect(() => setDraft(space.description), [space.id, space.description]);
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

function openThread(id: string) {
  spacesActions.setTab("threads");
  actions().selectConversation(id);
}

function SpaceOverview({ space, data, onTopic }: { space: Space; data: SpaceData; onTopic: (topic: string) => void }) {
  const building = isBuilding(space.backfill);
  const recent = useMemo(() => {
    const upcoming = data.timeline.filter((i) => i.kind === "upcoming").sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 1);
    const past = data.timeline.filter((i) => i.kind !== "upcoming").slice(0, upcoming.length ? 4 : 5);
    return [...upcoming, ...past];
  }, [data.timeline]);
  return (
    <div className="sp-content">
      <div className="sp-main">
        <SpaceIntro
          space={space}
          compact={building}
          detail={building ? `New Space · ${rulesSummaryShort(space)}. The logo shows once the domain’s icon is fetched.` : undefined}
        />
        {building ? (
          <BuildingMain space={space} data={data} />
        ) : (
          <>
            <div className="sp-group">
              <GroupHead icon={<ArrowUpRight aria-hidden />} warn title="You owe them" count={data.loops.youOwe.length} hint="Oldest first" />
              {data.loops.youOwe.length ? data.loops.youOwe.map((loop) => <LoopRow key={loop.conversationID} loop={loop} data={data} you />) : <div className="sp-group-empty sp-t-hint">Nothing waiting on you.</div>}
            </div>
            <div className="sp-group">
              <GroupHead icon={<ArrowDownLeft aria-hidden />} title="They owe you" count={data.loops.theyOwe.length} />
              {data.loops.theyOwe.length ? data.loops.theyOwe.map((loop) => <LoopRow key={loop.conversationID} loop={loop} data={data} />) : <div className="sp-group-empty sp-t-hint">Nobody owes you a reply.</div>}
            </div>
            <div className="sp-group">
              <GroupHead
                icon={<Clock aria-hidden />}
                title="Recent activity"
                hint={
                  <button type="button" className="sp-group-link sp-t-notice-action" onClick={() => spacesActions.setTab("timeline")}>
                    Open timeline
                  </button>
                }
              />
              {recent.length ? recent.map((item) => <TimelineRow key={item.id} item={item} now={data.now} />) : <div className="sp-group-empty sp-t-hint">No mail matches this Space yet. Add a domain or email in Configure.</div>}
            </div>
          </>
        )}
      </div>
      <aside className="sp-rail" aria-label="Properties">
        {building ? <BuildingRail space={space} data={data} /> : <OverviewRail space={space} data={data} onTopic={onTopic} />}
      </aside>
    </div>
  );
}

function rulesSummaryShort(space: Space): string {
  const first = space.rules.domains[0] ? `@${space.rules.domains[0]}` : space.rules.emails[0];
  return first ?? rulesSummary(space.rules);
}

function LoopRow({ loop, data, you }: { loop: SpaceData["loops"]["youOwe"][number]; data: SpaceData; you?: boolean }) {
  return (
    <button type="button" className="sp-loop" onClick={() => openThread(loop.conversationID)}>
      <PersonAvatar email={loop.personEmail} people={data.people} size={20} />
      <span className="sp-t-row-sender sp-trunc sp-grow">{loop.title}</span>
      <span className="sp-t-row-subject sp-c3 sp-trunc" style={{ flex: "0 1 auto", maxWidth: "45%" }}>{loop.detail}</span>
      <span className={you ? "sp-wait is-you sp-t-row-time" : "sp-wait sp-t-row-time"}>
        {you ? <ArrowUpRight aria-hidden /> : <ArrowDownLeft aria-hidden />}
        {daysLabel(loop.days)}
      </span>
    </button>
  );
}

const KIND_ICON = { email: Mail, meeting: Video, upcoming: Video, note: Sparkles } as const;

function TimelineRow({ item, now, clock }: { item: TimelineItem; now: number; clock?: boolean }) {
  const Icon = KIND_ICON[item.kind];
  const tagKind = item.kind === "note" ? "is-note" : item.kind === "email" ? "" : `is-${item.kind}`;
  return (
    <button type="button" className="sp-tl" onClick={() => item.conversationID && openThread(item.conversationID)}>
      <span className={`sp-tile is-${item.kind}`} aria-hidden>
        <Icon />
      </span>
      <span className="sp-tl-body">
        <span className="sp-tl-top">
          <span className="sp-t-row-title sp-trunc">{item.title}</span>
          <span className="sp-grow" />
          {item.tag ? <span className={`sp-tag sp-t-palette-chip ${tagKind}`}>{item.tag}</span> : null}
          <span className="sp-t-row-time sp-c3">{clock && item.kind !== "upcoming" ? new Date(item.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : itemTime(item.at, now, item.kind)}</span>
        </span>
        {item.meta ? <span className="sp-t-row-subject sp-c2 sp-trunc">{item.meta}</span> : null}
        {item.snippet ? <span className="sp-t-row-subject sp-c3 sp-trunc">{item.snippet}</span> : null}
      </span>
    </button>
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

function OverviewRail({ space, data, onTopic }: { space: Space; data: SpaceData; onTopic: (topic: string) => void }) {
  const calendar = useSpaces((s) => s.calendar);
  const cloud = useSpaces((s) => s.cloud);
  const conversations = useAppSelector((s) => s.conversations);
  const loops = data.loops.youOwe.length + data.loops.theyOwe.length;
  const meeting = nextMeeting(data);
  const last = data.match.threads[0] ? Date.parse(data.match.threads[0].lastMessageAt) : null;
  const members = data.roster.members;
  const [note, setNote] = useState(space.note);
  useEffect(() => setNote(space.note), [space.id, space.note]);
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
        <Prop k="Matched by" icon={<Globe aria-hidden />}>{rulesSummary(space.rules)}</Prop>
        <Prop k="Last activity" icon={<Mail aria-hidden />}>{last ? shortDay(last, data.now) : "—"}</Prop>
        <Prop k="On this Mac" icon={<HardDrive aria-hidden />}>{formatBytes(metadataBytes(data.match.threads.length, data.files.length))}</Prop>
      </RailSec>
      <RailSec title="Members" hint={members.length}>
        <div className="sp-members">
          <div className="sp-avstack">
            {members.slice(0, 5).map((m) => (
              <PersonAvatar key={m.email} email={m.email} name={m.name} people={data.people} size={22} />
            ))}
          </div>
          {members.length > 5 ? <span className="sp-t-count sp-c3">+{members.length - 5} more</span> : null}
          {members.length === 0 ? <span className="sp-t-hint sp-c3">No one yet</span> : null}
        </div>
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

function BuildingMain({ space, data }: { space: Space; data: SpaceData }) {
  const local = data.timeline.filter((i) => i.kind === "email").slice(0, 8);
  const ms = space.backfill.localMs;
  return (
    <>
      <div className="sp-buildwrap">
        <span className="sp-buildpill">
          <Spinner />
          <span className="sp-t-notice-strong">Building Space</span>
          <span className="sp-t-notice sp-trunc">· pulling older history from Gmail{data.calendarOn ? " & Calendar" : ""} · {space.backfill.historyFound} threads found</span>
        </span>
      </div>
      <div className="sp-group">
        <GroupHead icon={<HardDrive aria-hidden />} title="Already on this Mac" count={data.match.threads.length} hint={ms !== undefined ? `Shown in ${(Math.max(ms, 100) / 1000).toFixed(1)} s` : undefined} />
        {local.length ? local.map((item) => <TimelineRow key={item.id} item={item} now={data.now} />) : <div className="sp-group-empty sp-t-hint">Nothing in the local cache yet.</div>}
      </div>
      <div className="sp-group">
        <GroupHead icon={<Cloud aria-hidden />} title="Older history" hint={`Streaming in from Gmail · ${space.backfill.historyFound} found so far`} />
        {[0, 1, 2].map((i) => (
          <div key={i} className="sp-skel" aria-hidden>
            <i className="sp-skel-tile" />
            <span className="sp-skel-lines">
              <i style={{ width: `${46 - i * 6}%`, height: 10 }} />
              <i style={{ width: `${72 - i * 8}%`, height: 8 }} />
            </span>
            <i style={{ width: 40, height: 8 }} />
          </div>
        ))}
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
        <Prop k="Next meeting" icon={<Calendar aria-hidden />} tone="muted">{calendar.granted ? "Looking in Calendar…" : "Connect Calendar"}</Prop>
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
  const q = query.trim().toLowerCase();
  const threads = q ? data.match.threads.filter((t) => `${t.localTitle ?? ""} ${t.subject} ${t.preview ?? ""}`.toLowerCase().includes(q)) : data.match.threads;
  const inSpace = selectedID ? data.match.threadIds.has(selectedID) : false;
  return (
    <div className="sp-threads">
      <div className="sp-threads-list">
        <div className="sp-filters is-ruled" style={{ padding: "10px 16px" }}>
          <label className="sp-field" style={{ width: "100%" }}>
            <Search aria-hidden />
            <input value={query} placeholder={`Filter ${data.match.threads.length} threads`} onChange={(e) => onQuery(e.target.value)} />
          </label>
        </div>
        {threads.map((t) => {
          const from = (t.lastFrom ?? t.participantEmails[0] ?? "").toLowerCase();
          const pinned = space.pins.some((p) => p.kind === "thread" && p.id === t.id);
          return (
            <div key={t.id} className={`sp-threadrow${t.id === selectedID ? " is-selected" : ""}${t.unread ? " is-unread" : ""}`} role="button" tabIndex={0} onClick={() => actions().selectConversation(t.id)} onKeyDown={(e) => e.key === "Enter" && actions().selectConversation(t.id)}>
              {from ? <PersonAvatar email={from} people={data.people} size={24} /> : null}
              <span className="sp-tl-body">
                <span className="sp-tl-top">
                  <span className="sp-t-row-sender sp-trunc sp-grow">{t.localTitle || t.subject || "(no subject)"}</span>
                  <span className="sp-t-row-time sp-c3">{listTime(Date.parse(t.lastMessageAt), data.now)}</span>
                </span>
                <span className="sp-t-row-subject sp-c3 sp-trunc">{t.preview ?? ""}</span>
              </span>
              <button
                type="button"
                className={pinned ? "sp-iconbtn is-on" : "sp-iconbtn"}
                style={{ width: 22, height: 22 }}
                aria-label={pinned ? "Unpin from Space" : "Pin to Space"}
                title={pinned ? "Unpin from Space" : "Pin to Space"}
                onClick={(e) => {
                  e.stopPropagation();
                  if (pinned) spacesActions.unpin(space.id, t.id);
                  else spacesActions.pin(space.id, { kind: "thread", id: t.id });
                }}
              >
                <Pin aria-hidden />
              </button>
            </div>
          );
        })}
        {threads.length === 0 ? <div className="sp-group-empty sp-t-hint">{q ? `No thread matches “${query}”.` : "No threads match this Space yet."}</div> : null}
      </div>
      <div className="sp-threads-reader">
        {inSpace ? (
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
                <span className={calendar.error ? "sp-t-notice sp-error" : "sp-t-notice sp-c2"}>{calendar.error ?? "Read-only (calendar.readonly). Gmail sync and local mail stay as they are."}</span>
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
            <GroupHead icon={group.key === "upcoming" ? <Calendar aria-hidden /> : <Clock aria-hidden />} title={group.label} count={group.items.length} hint={group.hint || undefined} />
            {group.items.map((item) => (
              // Day groups already say the date, so rows show the time.
              <TimelineRow key={item.id} item={item} now={data.now} clock={group.key !== "upcoming"} />
            ))}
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
  return (
    <div className="sp-content">
      <div className="sp-main">
        <div className="sp-group" style={{ marginTop: 0 }}>
          <GroupHead icon={<Layers aria-hidden />} title="In this Space" count={members.length} hint={matchedBy ? `Matched by ${matchedBy}` : undefined} />
          <div className="sp-cols sp-t-count">
            <span className="sp-grow">Name</span>
            <span className="sp-col-rule">Matched by</span>
            <span className="sp-col-last">Last contact</span>
            <span className="sp-col-threads">Threads</span>
          </div>
          {members.map((m) => (
            <div key={m.email} className="sp-person">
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
            </div>
          ))}
          {members.length === 0 ? <div className="sp-group-empty sp-t-hint">Add a domain or email in Configure.</div> : null}
        </div>
        <div className="sp-group">
          <GroupHead icon={<AtSign aria-hidden />} title="Also in threads" count={outsiders.length} hint="CC’d or looped in. Not part of the Space until you add them." />
          {outsiders.map((o) => (
            <div key={o.email} className="sp-person">
              <PersonAvatar email={o.email} name={o.name} people={data.people} size={24} />
              <span className="sp-person-who">
                <span className="sp-t-row-sender sp-trunc">{o.name}</span>
                <span className="sp-t-row-subject sp-c3 sp-trunc">{o.email}</span>
              </span>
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
        </div>
        <div className="sp-foot-note">
          <Info aria-hidden />
          <span className="sp-t-hint">Add to Space adds that one email to Configure. Mute hides the person here without changing which threads are in the Space.</span>
        </div>
      </div>
    </div>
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
            <GroupHead icon={<File aria-hidden />} title={month.label} count={month.files.length} />
            {view === "grid" ? (
              <div className="sp-grid">
                {month.files.map((file) => (
                  <FileTile key={file.key} file={file} space={space} now={data.now} people={data.people} />
                ))}
              </div>
            ) : (
              <div className="sp-filelist">
                {month.files.map((file) => (
                  <button key={file.key} type="button" className="sp-filerow" onClick={() => openThread(file.conversationID)}>
                    <FileThumb file={file} />
                    <span className="sp-t-tile-name sp-trunc sp-grow">{file.name}</span>
                    <span className="sp-t-tile-meta">{fileMeta(file, data.people, data.now)}</span>
                  </button>
                ))}
              </div>
            )}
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

function FileThumb({ file }: { file: SpaceFile }) {
  const src = file.kind === "image" ? (file.attachment.dataURL ?? file.attachment.fileURL) : undefined;
  if (src) {
    return (
      <span className="sp-filethumb">
        <img src={src} alt="" draggable={false} />
      </span>
    );
  }
  if (file.kind === "pdf") {
    return (
      <span className="sp-filethumb is-pdf" aria-hidden>
        <i />
      </span>
    );
  }
  return <span className="sp-filethumb" aria-hidden>{typeLabel(file)}</span>;
}

function FileTile({ file, space, now, people }: { file: SpaceFile; space: Space; now: number; people: SpaceData["people"] }) {
  const pinned = space.pins.some((p) => p.kind === "file" && p.id === file.key);
  return (
    <button
      type="button"
      className="sp-filetile"
      title={file.name}
      onClick={() => openThread(file.conversationID)}
      onContextMenu={(e) => {
        e.preventDefault();
        if (pinned) spacesActions.unpin(space.id, file.key);
        else spacesActions.pin(space.id, { kind: "file", id: file.key, name: file.name });
      }}
    >
      <span className="sp-filetile-prev">
        <FileThumb file={file} />
      </span>
      <span className="sp-filetile-body">
        <span className="sp-t-tile-name sp-trunc">{file.name}</span>
        <span className="sp-t-tile-meta sp-trunc">{fileMeta(file, people, now)}</span>
      </span>
    </button>
  );
}

/** Used by the Configure rail: matches recomputed for an in-progress edit. */
export function liveMatch(space: Space) {
  return matchSpace(space, { ...spaceSource(), self: [...selfSet(selfAddresses())] });
}

export { getSpacesState };
