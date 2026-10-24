import { CircleUser, Keyboard, PenLine, Plug, Slash, SlidersHorizontal, SunMoon, Tag, Users } from "lucide-react";
import { settingsQueryMatches } from "../settingsKeyboard";
import { actions, type AppState, type SettingsSection } from "../store";

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; keywords: string; icon: typeof SunMoon }[] = [
  { id: "accounts", label: "Accounts", keywords: "google sign-in sign out mailbox sync", icon: CircleUser },
  { id: "general", label: "General", keywords: "notifications dock mute waiting inbox sort sent team badges", icon: SlidersHorizontal },
  { id: "theme", label: "Appearance", keywords: "theme color density window gradient icon", icon: SunMoon },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keyboard rebind chords keys", icon: Keyboard },
  { id: "labels", label: "Labels", keywords: "tags color hotkey", icon: Tag },
  { id: "slash", label: "Slash commands", keywords: "snippets commands quote", icon: Slash },
  { id: "signature", label: "Signature", keywords: "sign-off html template", icon: PenLine },
  { id: "review", label: "Review Window", keywords: "reviewers delay quiet hours", icon: Users },
  { id: "integrations", label: "Plugins", keywords: "slack hubspot grok tailscale", icon: Plug },
];

export function settingsSectionLabel(id: SettingsSection): string {
  return SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Preferences";
}

export function SettingsSidebar({
  state,
  query = "",
  selectedKey,
  onSelectKey,
}: {
  state: AppState;
  query?: string;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
}) {
  const sections = SETTINGS_SECTIONS.filter((section) =>
    settingsQueryMatches(query, section.label, section.keywords),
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
