import { ChartColumn, CircleUser, Keyboard, List, MessageSquare, PanelLeft, PenLine, Plug, Slash, SlidersHorizontal, SunMoon, Tag, Users, UsersRound } from "lucide-react";
import { settingsFindsMatching, settingsQueryMatches } from "../settingsKeyboard";
import { actions, type AppState, type SettingsSection } from "../store";

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; keywords: string; icon: typeof SunMoon }[] = [
  { id: "general", label: "General", keywords: "notifications dock mute waiting sent badges local search hybrid semantic modified send shift enter archive", icon: SlidersHorizontal },
  { id: "team", label: "Team members", keywords: "teammates domain work email people alignment right side", icon: UsersRound },
  { id: "theme", label: "Appearance", keywords: "theme color window gradient icon layout traffic lights", icon: SunMoon },
  { id: "sidebar", label: "Sidebar", keywords: "pages tabs hide show feed paper trail unread waiting sent drafts spam trash labels reorder", icon: PanelLeft },
  { id: "threadlist", label: "Thread list", keywords: "rows inbox sort z8l gmail double-click double click middle-click middle click wheel read unread archive trash delete todo hover actions gutter rename pop out preset classic subject first compact conversation custom preview density read dot bold background avatars attachment reply count", icon: List },
  { id: "threads", label: "Threads", keywords: "profile pictures pfp avatar bubbles quotes width comfortable wide full column messages length long runs", icon: MessageSquare },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keyboard rebind chords keys", icon: Keyboard },
  { id: "labels", label: "Labels", keywords: "tags color hotkey", icon: Tag },
  { id: "slash", label: "Slash commands", keywords: "snippets commands quote", icon: Slash },
  { id: "signature", label: "Signature", keywords: "sign-off html template", icon: PenLine },
  { id: "review", label: "Review Window", keywords: "reviewers delay quiet hours", icon: Users },
  { id: "integrations", label: "Plugins", keywords: "slack hubspot grok linear issue ticktick todo", icon: Plug },
  { id: "stats", label: "Stats for nerds", keywords: "stats nerds activity heatmap recipients hours volume emails per day", icon: ChartColumn },
  { id: "accounts", label: "Account", keywords: "google sign-in sign out mailbox sync backfill download history storage updates version build", icon: CircleUser },
];

export function settingsSectionLabel(id: SettingsSection): string {
  return SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Preferences";
}

/** True when the pointer is moving onto another settings nav row or the Close chip. */
export function pointerMovedToSettingsChrome(next: EventTarget | null): boolean {
  return next instanceof Element && Boolean(next.closest("[data-settings-nav], [data-settings-key='close']"));
}

const SIDEBAR_FOOTER = new Set<SettingsSection>(["stats", "accounts"]);

function SettingsNavRow({
  section,
  state,
  selectedKey,
  onSelectKey,
  onPointerSelectionEnd,
}: {
  section: (typeof SETTINGS_SECTIONS)[number];
  state: AppState;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
  onPointerSelectionEnd?: () => void;
}) {
  const Icon = section.icon;
  const active = state.settingsSection === section.id;
  const selected = selectedKey === section.id;
  const tabStop = selected || ((selectedKey == null || selectedKey === "close") && active);
  return (
    <button
      className={["settings-nav-row", active ? "is-active" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
      type="button"
      tabIndex={tabStop ? 0 : -1}
      data-settings-nav=""
      data-settings-key={section.id}
      aria-current={active ? "page" : undefined}
      onClick={() => actions().selectSettingsSection(section.id)}
      onFocus={() => onSelectKey?.(section.id)}
      onPointerEnter={() => onSelectKey?.(section.id)}
      onPointerLeave={(event) => {
        if (pointerMovedToSettingsChrome(event.relatedTarget)) return;
        onPointerSelectionEnd?.();
      }}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      <span>{section.label}</span>
    </button>
  );
}

export function SettingsSidebar({
  state,
  query = "",
  selectedKey,
  onSelectKey,
  onPointerSelectionEnd,
}: {
  state: AppState;
  query?: string;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
  /** Pointer left the nav without entering another row. Restore keyboard selection. */
  onPointerSelectionEnd?: () => void;
}) {
  const findSections = new Set(settingsFindsMatching(query).map((item) => item.section));
  const sections = SETTINGS_SECTIONS.filter(
    (section) => settingsQueryMatches(query, section.label, section.keywords) || findSections.has(section.id),
  );
  const main = sections.filter((section) => !SIDEBAR_FOOTER.has(section.id));
  const footer = sections.filter((section) => SIDEBAR_FOOTER.has(section.id));
  const rowProps = { state, selectedKey, onSelectKey, onPointerSelectionEnd };
  return (
    <aside className="settings-sidebar">
      <nav id="settings-section-nav" className="settings-sidebar-menu" aria-label="Preference sections">
        <div className="settings-sidebar-nav">
          {sections.length === 0 ? <p className="settings-nav-empty">No sections match</p> : null}
          {main.map((section) => (
            <SettingsNavRow key={section.id} section={section} {...rowProps} />
          ))}
        </div>
        {footer.length > 0 ? (
          <div className="settings-sidebar-foot">
            {footer.map((section) => (
              <SettingsNavRow key={section.id} section={section} {...rowProps} />
            ))}
          </div>
        ) : null}
      </nav>
    </aside>
  );
}
