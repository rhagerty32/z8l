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
import { actions, userLabelsOn, type AppState } from "../store";
import { labelSwatch } from "../labelStorage";
import { conversationHasTodo, resolveTodoLabelId } from "../todo";
import { layoutRowGeometry } from "../threadRowLayout";
import {
  THREAD_LIST_PRESETS,
  THREAD_LIST_PRESET_COPY,
  THREAD_LIST_PRESET_ORDER,
  THREAD_LIST_UNREAD,
  TL_AVATAR,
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
import { ThreadRowEditor } from "./ThreadRowEditor";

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
  labels: { name: string; color: string }[];
  pinned?: boolean;
  muted?: boolean;
  todo?: boolean;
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
    labels: [{ name: "Ops", color: "#45b06b" }],
    todo: true,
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
    labels: [{ name: "Finance", color: "#a55bd6" }],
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
    labels: [],
    pinned: true,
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
export function newestPreviewThreads(state: Pick<AppState, "conversations" | "messages" | "people" | "account" | "google" | "gmailLabels">): PreviewThread[] {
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
      labels: userLabelsOn(c, state.gmailLabels).map((label) => ({ name: label.name, color: labelSwatch(label) })),
      pinned: Boolean(c.pinnedAt),
      todo: conversationHasTodo(c, resolveTodoLabelId(state.gmailLabels)),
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
  const layout = useAppPrefs().threadRowLayout.layout;
  const geo = layoutRowGeometry(layout, tl.density, wide);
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
      <span aria-hidden="true" />
      {showQuick ? <PreviewQuick thread={thread} /> : null}
      <ThreadRowBody
        tl={tl}
        layout={layout}
        wide={wide}
        unread={thread.unread}
        pinned={thread.pinned}
        muted={thread.muted}
        todoOn={thread.todo}
        sender={thread.sender}
        senderEmail={thread.person.email}
        subject={thread.subject}
        subjectEmpty={thread.subject === "(no subject)"}
        preview={thread.preview}
        hasPreview={Boolean(thread.preview)}
        invite={thread.invite}
        time={thread.time}
        attachCount={thread.attachCount}
        messageCount={thread.messageCount}
        labels={
          thread.labels.length > 0 ? (
            <span className="conv-labels">
              {thread.labels.slice(0, 3).map((label) => (
                <span key={label.name} className="conv-label" title={label.name}>
                  <span className="conv-label-dot" style={{ background: label.color }} />
                </span>
              ))}
              {thread.labels.length > 3 ? <span className="conv-count">+{thread.labels.length - 3}</span> : null}
            </span>
          ) : undefined
        }
        labelsCount={thread.labels.length}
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

/** Custom layout summary for the preview card. */
export function customSummary(tl: ThreadListSettings): string {
  const base = THREAD_LIST_PRESET_COPY[tl.customBase].title;
  return `Your own mix, started from ${base}. Open Customize to drag items between the top, middle, bottom and hidden lines.`;
}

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
  const custom = prefs.threadRowLayout.preset === "custom";
  const [editorOpen, setEditorOpen] = useState(false);
  const threads = newestPreviewThreads(state);
  const listHeight = useListHeight();
  const geo = layoutRowGeometry(prefs.threadRowLayout.layout, tl.density, false);
  const onScreen = threadsOnScreen(listHeight, geo.height);
  const copy = THREAD_LIST_PRESET_COPY[prefs.threadRowLayout.preset];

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
                {geo.height} px rows in a {listHeight} px list. Every row is the same height, and wide rows in vertical mode follow the
                same layout.
              </p>
              <button type="button" className="tl-customize-btn" onClick={() => setEditorOpen(true)}>
                Customize…
              </button>
            </div>
          </div>
          {editorOpen ? <ThreadRowEditor onClose={() => setEditorOpen(false)} /> : null}

          <SectionHead title="Layout" aside="Pick a starting point, then Customize to drag items" />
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

          <SectionHead title="Details" />
          <div className="tl-group">
            <OptionRow title="Density" info="Changes row height and text size together.">
              <Segmented label="Density" value={tl.density} options={[...ROW_OPTIONS.density]} onChange={(density) => patchThreadListPrefs({ density })} />
            </OptionRow>
            <OptionRow title="Unread">
              <Segmented label="Unread" value={tl.unread} options={THREAD_LIST_UNREAD} onChange={(unread) => patchThreadListPrefs({ unread })} />
            </OptionRow>
            <OptionRow title="Unread background" info="Light theme-colored wash behind unread rows.">
              <PrefSwitch label="Unread background" on={tl.unreadFill} onChange={(unreadFill) => patchThreadListPrefs({ unreadFill })} />
            </OptionRow>
          </div>
        </div>
      </div>
    </div>
  );
}
