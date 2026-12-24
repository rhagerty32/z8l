import type { Conversation, ConversationInvite, InboxSortMode, Nav, Person, PersonColor } from "../types";
import { inviteRowTitle } from "../invites/inviteFormat";
import { presentEsignList } from "../esign/parse";
import { EsignListStatus } from "../esign/SignatureCard";
import { visibleAttachments } from "../invites/inviteAttachments";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { THREAD_DOUBLE_CLICKS, THREAD_MIDDLE_CLICKS, patchAppPrefs, patchThreadListPrefs, resetThreadListPrefs, setThreadListPreset, useAppPrefs } from "../appPrefs";
import { INBOX_SORT_MODES, resolveNav } from "../inboxSort";
import { accountPerson, personForEmail, relativeListTime, snippet } from "../format";
import { initialsFrom, selfEmailSet } from "../person";
import { settingsFindId } from "../settingsKeyboard";
import { actions, type AppState } from "../store";
import {
  THREAD_LIST_PRESETS,
  THREAD_LIST_PRESET_COPY,
  THREAD_LIST_PRESET_ORDER,
  THREAD_LIST_UNREAD,
  TL_AVATAR,
  changedFromBase,
  threadRowGeometry,
  threadsOnScreen,
  type ThreadListPresetId,
  type ThreadListRow,
  type ThreadListSettings,
} from "../threadListSettings";
import { Avatar } from "./Avatar";
import { GeneralSection, PrefSwitch, handleSwitchRowClick } from "./SettingsGeneral";
import { InfoTip } from "./InfoTip";
import { ReviewFieldMenu } from "./ReviewBar";
import { resolveQuick } from "./RowQuickActions";
import { SettingsRowQuick } from "./SettingsRowQuick";
import { ThreadRowBody } from "./ThreadRowBody";

/** One preview row: the user's real thread, or a fixture when the mailbox is empty. */
export type PreviewThread = {
  id: string;
  sender: string;
  person: Person;
  subject: string;
  preview: ReactNode;
  time: string;
  unread: boolean;
  attachCount: number;
  messageCount: number;
  /** Calendar invite chip in place of the preview. */
  invite?: ConversationInvite;
};

/** 9 AM three days out, so the sample chip reads like a real upcoming invite. */
function sampleInviteStart(): number {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

const FIXTURE_COLORS: PersonColor[] = ["green", "purple", "orange"];

function fixturePerson(name: string, index: number): Person {
  return { name, email: `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`, initials: initialsFrom(name), color: FIXTURE_COLORS[index % 3] };
}

export const PREVIEW_FIXTURES: PreviewThread[] = [
  {
    id: "fx-1",
    sender: "Dean Smith",
    person: fixturePerson("Dean Smith", 0),
    subject: "Access Control Review",
    preview: "Walked the garage with facilities this morning. Two gates still fail the badge test at the east entrance, notes inside.",
    time: "9:42 AM",
    unread: true,
    attachCount: 2,
    messageCount: 4,
  },
  {
    id: "fx-2",
    sender: "Cooper Young",
    person: fixturePerson("Cooper Young", 1),
    subject: "Revenue Share Update",
    preview: "November numbers are in. Net is up 11% after the rate change, and I split it out by property in the sheet.",
    time: "9:18 AM",
    unread: true,
    attachCount: 1,
    messageCount: 3,
  },
  {
    id: "fx-3",
    sender: "Lorenzo Vitale",
    person: fixturePerson("Lorenzo Vitale", 2),
    subject: "Hotel parking rollout",
    preview: "The hotel wants to start the valet pilot on the 14th. Can we confirm signage and the QR codes by Friday?",
    time: "8:51 AM",
    unread: false,
    attachCount: 0,
    messageCount: 6,
    invite: {
      uid: "fx-3-invite",
      title: "Hotel parking rollout",
      provider: "teams",
      startMs: sampleInviteStart(),
      endMs: sampleInviteStart() + 30 * 60_000,
      state: "request",
      rsvp: "accepted",
    },
  },
];

/** The three newest threads in the account, newest first. Fixtures fill in when there are none. */
export function newestPreviewThreads(state: Pick<AppState, "conversations" | "messages" | "people" | "account" | "google">): PreviewThread[] {
  const self = selfEmailSet(state.account, state.google?.email);
  const newest = [...state.conversations]
    .filter((c) => c.mailbox !== "trash" && c.mailbox !== "spam")
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .slice(0, 3);
  if (newest.length === 0) return PREVIEW_FIXTURES;
  return newest.map((c) => {
    const others = c.participantEmails
      .filter((email) => !self.has(email.toLowerCase()))
      .map((email) => personForEmail(state.people, email))
      .filter((p): p is Person => Boolean(p));
    const me = state.account ? accountPerson(state.account) : fixturePerson("You", 0);
    const first = (p: Person) => p.name.split(/\s+/)[0] || p.name;
    const sender =
      others.length === 0
        ? "You"
        : others.length === 1
          ? others[0].name
          : others.length === 2
            ? `${first(others[0])}, ${first(others[1])}`
            : `${first(others[0])}, ${first(others[1])} +${others.length - 2}`;
    const messages = state.messages[c.id] ?? [];
    const rawPreview = messages.length > 0 ? snippet(messages) : (c.preview ?? "");
    const esignList = presentEsignList({
      subject: c.subject,
      preview: rawPreview,
      localTitle: c.localTitle,
      messages: messages.length > 0 ? messages : undefined,
      stored: c.esign,
    });
    return {
      id: c.id,
      sender: esignList ? sender.replace(/\s*\(via Google Workspace eSignatures\)\s*$/i, "") : sender,
      person: others[0] ?? me,
      subject: (c.invite ? inviteRowTitle(c) : esignList?.title || c.localTitle?.trim() || c.subject.trim()) || "(no subject)",
      preview: esignList ? <EsignListStatus mark={esignList.mark} /> : rawPreview,
      time: relativeListTime(c.lastMessageAt),
      unread: c.unread,
      attachCount: messages.length > 0 ? messages.reduce((n, m) => n + visibleAttachments(m).length, 0) : (c.attachmentCount ?? 0),
      messageCount: messages.length > 0 ? messages.length : (c.messageCount ?? 0),
      invite: c.invite,
    };
  });
}

/** A static copy of a list row (settings preview). Same renderer and CSS as the inbox. */
export function StaticThreadRow({
  tl,
  wide = false,
  thread,
  showQuick = false,
}: {
  tl: ThreadListRow;
  wide?: boolean;
  thread: PreviewThread;
  showQuick?: boolean;
}) {
  const geo = threadRowGeometry(tl, wide);
  const size = TL_AVATAR[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1];
  return (
    <div
      className={["conv-row", "tl-row", wide ? "is-wide" : "", thread.unread ? "is-unread" : "", showQuick ? "is-quick-shown" : ""].filter(Boolean).join(" ")}
      data-tl-density={tl.density}
      data-tl-unread={tl.unread}
      data-tl-quick={showQuick ? geo.quick : undefined}
      style={{ "--conv-row-height": `${geo.height}px`, "--tl-pad": `${geo.pad}px`, "--tl-first-lh": `${geo.firstLine}px` } as CSSProperties}
      aria-hidden="true"
    >
      <span className={thread.unread ? "unread-dot" : "unread-dot is-off"} />
      {showQuick ? <PreviewQuick thread={thread} /> : null}
      <ThreadRowBody
        tl={tl}
        wide={wide}
        sender={thread.sender}
        subject={thread.subject}
        subjectEmpty={thread.subject === "(no subject)"}
        preview={thread.preview}
        hasPreview={Boolean(thread.preview)}
        invite={thread.invite}
        time={thread.time}
        attachCount={thread.attachCount}
        messageCount={thread.messageCount}
        avatar={<Avatar person={thread.person} size={size} />}
      />
    </div>
  );
}

/** The first preview row, frozen in the hover state, so the gutter buttons sit on a real thread. */
function PreviewQuick({ thread }: { thread: PreviewThread }) {
  const slots = useAppPrefs().rowQuickActions;
  if (slots.top === "none" && slots.bottom === "none") return null;
  const conversation = {
    id: thread.id,
    unread: thread.unread,
    mailbox: "inbox",
    pinnedAt: null,
  } as Conversation;
  const top = resolveQuick(slots.top, conversation, null);
  const bottom = resolveQuick(slots.bottom, conversation, null);
  return (
    <div className="conv-quick">
      <span className={top ? `conv-quick-btn${top.tone ? " is-danger" : ""}` : "conv-quick-btn is-empty"}>{top?.icon}</span>
      <span className={bottom ? `conv-quick-btn${bottom.tone ? " is-danger" : ""}` : "conv-quick-btn is-empty"}>{bottom?.icon}</span>
    </div>
  );
}

const DENSITY_WORD = { compact: "compact", default: "default", comfy: "comfy" } as const;

/** "Started from Classic, then changed: comfy density, avatars on, no reply count." */
export function customSummary(tl: ThreadListSettings): string {
  const changed = changedFromBase(tl);
  const base = THREAD_LIST_PRESET_COPY[tl.customBase].title;
  if (changed.size === 0) return `Your own mix. Same as ${base} for now.`;
  const parts: string[] = [];
  for (const key of changed) {
    if (key === "density") parts.push(`${DENSITY_WORD[tl.density]} density`);
    else if (key === "avatars") parts.push(tl.avatars ? "avatars on" : "no avatars");
    else if (key === "replyCount") parts.push(tl.replyCount ? "reply count on" : "no reply count");
    else if (key === "attachmentCount") parts.push(tl.attachmentCount ? "attachment count on" : "no attachment count");
    else if (key === "unread") parts.push(`unread as ${THREAD_LIST_UNREAD.find((u) => u.id === tl.unread)?.title.toLowerCase()}`);
    else if (key === "topLine") parts.push(`${tl.topLine} on top`);
    else if (key === "secondary") parts.push(SECONDARY_WORD[tl.secondary](tl.topLine === "sender" ? "subject" : "sender"));
    else if (key === "preview") parts.push(tl.preview === 0 ? "no preview" : `${tl.preview}-line preview`);
    else if (key === "time") parts.push(tl.time === "end" ? "time on the right" : "time after sender");
  }
  return `Your own mix. Started from ${base}, then changed: ${parts.join(", ")}.`;
}

const SECONDARY_WORD: Record<ThreadListRow["secondary"], (field: string) => string> = {
  topLine: (f) => `${f} on the top line`,
  ownLine: (f) => `${f} on its own line`,
  withPreview: (f) => `${f} with the preview`,
  hidden: (f) => `${f} hidden`,
};

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; title: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="tl-seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={String(option.id)}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          className={value === option.id ? "is-on" : undefined}
          onClick={() => onChange(option.id)}
        >
          {option.title}
        </button>
      ))}
    </div>
  );
}

function OptionRow({ title, hint, info, changed, children }: { title: string; hint?: string; info?: string; changed?: boolean; children: ReactNode }) {
  const switchChild =
    children && typeof children === "object" && "type" in children && children.type === PrefSwitch
      ? (children.props as { on: boolean; onChange: (on: boolean) => void; disabled?: boolean })
      : null;
  return (
    <div
      className={switchChild ? "tl-option settings-switch-row" : "tl-option"}
      onClick={switchChild ? (event) => handleSwitchRowClick(event, switchChild.on, switchChild.onChange, switchChild.disabled) : undefined}
    >
      <div className="tl-option-text">
        <span className="tl-option-title">
          {title}
          {info ? <InfoTip text={info} /> : null}
          {changed ? <span className="tl-changed-dot" title="Changed from the preset" aria-label="changed" /> : null}
        </span>
        {hint ? <span className="tl-option-hint">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function SectionHead({ title, aside }: { title: string; aside?: string }) {
  return (
    <div className="tl-section-head" data-settings-find={settingsFindId(title)}>
      <h3>{title}</h3>
      {aside ? <span>{aside}</span> : null}
    </div>
  );
}

/** Skeleton of a row layout for the preset cards. Bars only; no text. */
export function PresetSkeleton({ row }: { row: ThreadListRow }) {
  const rows = row.secondary === "topLine" && row.preview === 0 ? 4 : 3;
  const colors = ["#45b06b", "#a55bd6", "#ef8c1f", "#45b06b"];
  return (
    <span className="tl-skel" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => {
        const unread = i < 1;
        const subjectTop = row.topLine === "subject";
        const lines: ReactNode[] = [];
        const top = (
          <span className="tl-skel-line" key="t">
            <span className={subjectTop ? "tl-skel-bar is-strong is-wide" : "tl-skel-bar is-strong"} />
            {row.secondary === "topLine" ? <span className="tl-skel-bar is-mid" /> : null}
            {row.secondary === "topLine" && row.preview === 1 ? <span className="tl-skel-bar is-soft is-fill" /> : null}
            <span className="tl-skel-bar is-time" />
          </span>
        );
        lines.push(top);
        if (row.secondary === "ownLine") lines.push(<span className="tl-skel-line" key="o"><span className="tl-skel-bar is-mid is-short" /></span>);
        if (row.secondary === "withPreview") {
          lines.push(
            <span className="tl-skel-line" key="p">
              <span className="tl-skel-bar is-mid" />
              {row.preview > 0 ? <span className="tl-skel-bar is-soft is-fill" /> : null}
            </span>,
          );
          if (row.preview === 2) lines.push(<span className="tl-skel-line" key="p2"><span className="tl-skel-bar is-soft is-fill" /></span>);
        } else if (row.preview > 0 && !(row.secondary === "topLine" && row.preview === 1)) {
          for (let l = 0; l < row.preview; l += 1) lines.push(<span className="tl-skel-line" key={`p${l}`}><span className="tl-skel-bar is-soft is-fill" /></span>);
        }
        return (
          <span className="tl-skel-row" key={i}>
            <span className={unread && row.unread !== "bold" ? "tl-skel-dot" : "tl-skel-dot is-off"} />
            {row.avatars ? <span className="tl-skel-avatar" style={{ background: colors[i] }} /> : null}
            <span className="tl-skel-lines">{lines}</span>
          </span>
        );
      })}
    </span>
  );
}

function useListHeight(): number {
  const [height, setHeight] = useState(716);
  useEffect(() => {
    const pane = document.querySelector<HTMLElement>(".list-pane");
    if (!pane) return;
    const apply = () => {
      if (pane.clientHeight > 100) setHeight(pane.clientHeight);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  return height;
}

const ROW_OPTIONS = {
  topLine: [
    { id: "sender", title: "Sender" },
    { id: "subject", title: "Subject" },
  ],
  secondary: [
    { id: "topLine", title: "Top line" },
    { id: "ownLine", title: "Own line" },
    { id: "withPreview", title: "With preview" },
    { id: "hidden", title: "Hidden" },
  ],
  preview: [
    { id: "0", title: "Off" },
    { id: "1", title: "1 line" },
    { id: "2", title: "2 lines" },
  ],
  time: [
    { id: "end", title: "Right edge" },
    { id: "inline", title: "After sender" },
  ],
  density: [
    { id: "compact", title: "Compact" },
    { id: "default", title: "Default" },
    { id: "comfy", title: "Comfy" },
  ],
} as const;

function applyInboxSort(mode: InboxSortMode, nav: Nav) {
  patchAppPrefs({ inboxSortMode: mode });
  if (nav.kind === "tab" || nav.kind === "z8l" || nav.kind === "unread") {
    actions().selectNav(resolveNav(nav, mode));
  }
}

/** Settings › Threads. */
export function SettingsThreadList({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const tl = prefs.threadList;
  const custom = tl.preset === "custom";
  const changed = changedFromBase(tl);
  const threads = newestPreviewThreads(state);
  const listHeight = useListHeight();
  const geo = threadRowGeometry(tl, false);
  const onScreen = threadsOnScreen(listHeight, geo.height);
  const copy = THREAD_LIST_PRESET_COPY[tl.preset];
  const otherField = tl.topLine === "sender" ? "Subject" : "Sender";

  return (
    <div className="settings-general tl-pane">
      <header className="settings-header">
        <div>
          <h2>Thread list</h2>
          <p>How the inbox is grouped, what a click does, and what each row shows. One setting for every account, and for vertical mode.</p>
        </div>
        {custom ? (
          <div className="settings-header-actions">
            <button className="text-btn" type="button" onClick={resetThreadListPrefs}>
              Reset to default
            </button>
          </div>
        ) : null}
      </header>
      <div className="settings-body tl-scroll">
        <div className="tl-column">
          <SectionHead title="Behavior" aside="Grouping and clicks" />
          <GeneralSection
            kicker="Inbox sort"
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Inbox sort"
                showLabel={false}
                value={prefs.inboxSortMode}
                options={INBOX_SORT_MODES.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  if (id === "z8l" || id === "gmail") applyInboxSort(id, state.nav);
                }}
              />
            }
          />

          <GeneralSection
            kicker="Double-click a thread"
            info="Single click still opens the thread."
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Double-click a thread"
                showLabel={false}
                value={prefs.threadDoubleClick}
                options={THREAD_DOUBLE_CLICKS.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  const choice = THREAD_DOUBLE_CLICKS.find((option) => option.id === id);
                  if (choice) patchAppPrefs({ threadDoubleClick: choice.id });
                }}
              />
            }
          />

          <GeneralSection
            kicker="Middle-click a thread"
            info="Applies to every checked thread, if any are checked."
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Middle-click a thread"
                showLabel={false}
                value={prefs.threadMiddleClick}
                options={THREAD_MIDDLE_CLICKS.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  const choice = THREAD_MIDDLE_CLICKS.find((option) => option.id === id);
                  if (choice) patchAppPrefs({ threadMiddleClick: choice.id });
                }}
              />
            }
          />

          <SettingsRowQuick />

          <SectionHead title="Appearance" aside="Your three newest threads, live" />
          <div className="tl-preview-card">
            <div className="tl-preview-list tl-static-rows">
              {threads.map((thread, index) => (
                <StaticThreadRow key={thread.id} tl={tl} thread={thread} showQuick={index === 0} />
              ))}
            </div>
            <div className="tl-preview-info">
              <span className="tl-preview-kicker">{custom ? "Custom" : "Preset"}</span>
              <strong className="tl-preview-name">{copy.title}</strong>
              <p className="tl-preview-detail">{custom ? customSummary(tl) : copy.detail}</p>
              <p className="tl-preview-count">
                <strong>{onScreen}</strong> threads on screen
              </p>
              <p className="tl-preview-foot">
                {geo.height} px rows in a {listHeight} px list. Wide rows in vertical mode follow the same settings.
              </p>
            </div>
          </div>

          <SectionHead title="Layout" aside="Pick a starting point" />
          <div className="tl-presets" role="radiogroup" aria-label="Thread list layout">
            {THREAD_LIST_PRESET_ORDER.map((id: ThreadListPresetId) => {
              const on = tl.preset === id;
              const row = id === "custom" ? tl : THREAD_LIST_PRESETS[id];
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={["tl-preset", on ? "is-on" : "", id === "custom" ? "is-custom" : ""].filter(Boolean).join(" ")}
                  data-tl-preset={id}
                  onClick={() => setThreadListPreset(id)}
                >
                  <span className="tl-preset-thumb">
                    <PresetSkeleton row={row} />
                  </span>
                  <span className="tl-preset-label">
                    <span className="tl-radio" aria-hidden="true" />
                    {THREAD_LIST_PRESET_COPY[id].title}
                  </span>
                </button>
              );
            })}
          </div>

          <SectionHead title="Row" aside="Changing any option switches to Custom" />
          <div className="tl-group">
            <OptionRow title="Top line" changed={changed.has("topLine")}>
              <Segmented label="Top line" value={tl.topLine} options={[...ROW_OPTIONS.topLine]} onChange={(topLine) => patchThreadListPrefs({ topLine })} />
            </OptionRow>
            <OptionRow title={otherField} changed={changed.has("secondary")}>
              <Segmented
                label={otherField}
                value={tl.secondary}
                options={[...ROW_OPTIONS.secondary]}
                onChange={(secondary) => patchThreadListPrefs({ secondary })}
              />
            </OptionRow>
            <OptionRow title="Preview" changed={changed.has("preview")}>
              <Segmented
                label="Preview"
                value={String(tl.preview) as "0" | "1" | "2"}
                options={[...ROW_OPTIONS.preview]}
                onChange={(value) => patchThreadListPrefs({ preview: Number(value) as 0 | 1 | 2 })}
              />
            </OptionRow>
            <OptionRow title="Time" changed={changed.has("time")}>
              <Segmented label="Time" value={tl.time} options={[...ROW_OPTIONS.time]} onChange={(time) => patchThreadListPrefs({ time })} />
            </OptionRow>
          </div>

          <SectionHead title="Details" />
          <div className="tl-group">
            <OptionRow title="Density" info="Changes row height and text size together." changed={changed.has("density")}>
              <Segmented label="Density" value={tl.density} options={[...ROW_OPTIONS.density]} onChange={(density) => patchThreadListPrefs({ density })} />
            </OptionRow>
            <OptionRow title="Unread" changed={changed.has("unread")}>
              <Segmented label="Unread" value={tl.unread} options={THREAD_LIST_UNREAD} onChange={(unread) => patchThreadListPrefs({ unread })} />
            </OptionRow>
            <OptionRow title="Unread background" info="Light theme-colored wash behind unread rows.">
              <PrefSwitch label="Unread background" on={tl.unreadFill} onChange={(unreadFill) => patchThreadListPrefs({ unreadFill })} />
            </OptionRow>
            <OptionRow title="Avatars" changed={changed.has("avatars")}>
              <PrefSwitch label="Avatars" on={tl.avatars} onChange={(avatars) => patchThreadListPrefs({ avatars })} />
            </OptionRow>
            <OptionRow title="Attachment count" changed={changed.has("attachmentCount")}>
              <PrefSwitch label="Attachment count" on={tl.attachmentCount} onChange={(attachmentCount) => patchThreadListPrefs({ attachmentCount })} />
            </OptionRow>
            <OptionRow title="Reply count" changed={changed.has("replyCount")}>
              <PrefSwitch label="Reply count" on={tl.replyCount} onChange={(replyCount) => patchThreadListPrefs({ replyCount })} />
            </OptionRow>
          </div>
        </div>
      </div>
    </div>
  );
}
