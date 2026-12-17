import { ChartColumn, CircleUser, Keyboard, List, PanelLeft, PenLine, Plug, Slash, SlidersHorizontal, SunMoon, Tag, Users, UsersRound } from "lucide-react";
import { settingsFindsMatching, settingsQueryMatches } from "../settingsKeyboard";
import { actions, type AppState, type SettingsSection } from "../store";

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; keywords: string; icon: typeof SunMoon }[] = [
  { id: "accounts", label: "Account", keywords: "google sign-in sign out mailbox sync backfill download history storage", icon: CircleUser },
  { id: "stats", label: "Stats for nerds", keywords: "stats nerds activity heatmap recipients hours volume emails per day", icon: ChartColumn },
  { id: "general", label: "General", keywords: "notifications dock mute waiting sent badges local search hybrid semantic", icon: SlidersHorizontal },
  { id: "team", label: "Team members", keywords: "teammates domain work email people alignment right side", icon: UsersRound },
  { id: "theme", label: "Appearance", keywords: "theme color window gradient icon thread studio bubbles", icon: SunMoon },
  { id: "sidebar", label: "Sidebar", keywords: "pages tabs hide show feed paper trail unread waiting sent drafts spam trash labels reorder", icon: PanelLeft },
  { id: "threadlist", label: "Threads", keywords: "thread list rows inbox sort z8l gmail double-click double click middle-click middle click wheel read unread archive trash delete todo hover actions gutter rename pop out preset classic subject first compact conversation custom preview density read dot bold background avatars attachment reply count", icon: List },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keyboard rebind chords keys", icon: Keyboard },
  { id: "labels", label: "Labels", keywords: "tags color hotkey", icon: Tag },
  { id: "slash", label: "Slash commands", keywords: "snippets commands quote", icon: Slash },
  { id: "signature", label: "Signature", keywords: "sign-off html template", icon: PenLine },
  { id: "review", label: "Review Window", keywords: "reviewers delay quiet hours", icon: Users },
  { id: "integrations", label: "Plugins", keywords: "slack hubspot grok", icon: Plug },
];

export function settingsSectionLabel(id: SettingsSection): string {
  return SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Preferences";
}

/** True when the pointer is moving onto another settings nav row or the Close chip. */
export function pointerMovedToSettingsChrome(next: EventTarget | null): boolean {
  return next instanceof Element && Boolean(next.closest("[data-settings-nav], [data-settings-key='close']"));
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
  return (
    <aside className="settings-sidebar">
      <nav id="settings-section-nav" className="settings-sidebar-nav" aria-label="Preference sections">
        {sections.length === 0 ? <p className="settings-nav-empty">No sections match</p> : null}
        {sections.map((section) => {
          const Icon = section.icon;
          const active = state.settingsSection === section.id;
          const selected = selectedKey === section.id;
          const tabStop = selected || ((selectedKey == null || selectedKey === "close") && active);
          return (
            <button
              key={section.id}
              className={["settings-nav-row", active ? "is-active" : "", selected ? "is-selected" : ""]
                .filter(Boolean)
                .join(" ")}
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
        })}
      </nav>
    </aside>
  );
}
