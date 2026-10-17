import { CircleUser, Keyboard, PenLine, Plug, Slash, SlidersHorizontal, SunMoon, Tag, Users } from "lucide-react";
import { actions, type AppState, type SettingsSection } from "../store";

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; icon: typeof SunMoon }[] = [
  { id: "accounts", label: "Accounts", icon: CircleUser },
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "theme", label: "Appearance", icon: SunMoon },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "labels", label: "Labels", icon: Tag },
  { id: "slash", label: "Slash commands", icon: Slash },
  { id: "signature", label: "Signature", icon: PenLine },
  { id: "review", label: "Review Window", icon: Users },
  { id: "integrations", label: "Plugins", icon: Plug },
];

export function settingsSectionLabel(id: SettingsSection): string {
  return SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Preferences";
}

export function SettingsSidebar({
  state,
  selectedKey,
  onSelectKey,
}: {
  state: AppState;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
}) {
  return (
    <aside className="settings-sidebar">
      <nav className="settings-sidebar-nav" aria-label="Preference sections">
        {SETTINGS_SECTIONS.map((section) => {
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
