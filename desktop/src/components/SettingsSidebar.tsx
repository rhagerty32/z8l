import { ChevronLeft, CircleUser, Keyboard, PenLine, Plug, Slash, SlidersHorizontal, SunMoon, Tag } from "lucide-react";
import { actions, type AppState, type SettingsSection } from "../store";
import { TrafficLights } from "./TrafficLights";

const SECTIONS: { id: SettingsSection; label: string; icon: typeof SunMoon }[] = [
  { id: "accounts", label: "Accounts", icon: CircleUser },
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "theme", label: "Appearance", icon: SunMoon },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "labels", label: "Labels", icon: Tag },
  { id: "slash", label: "Slash commands", icon: Slash },
  { id: "signature", label: "Signature", icon: PenLine },
  { id: "integrations", label: "Integrations", icon: Plug },
];

export function SettingsSidebar({ state }: { state: AppState }) {
  return (
    <aside className="settings-sidebar">
      <TrafficLights dragLeft="240px" />
      <button className="settings-back-link" type="button" onClick={() => actions().closeSettings()}>
        <ChevronLeft size={16} strokeWidth={1.75} aria-hidden />
        Back to app
      </button>
      <nav className="settings-sidebar-nav">
        <div className="settings-nav-label">App</div>
        {SECTIONS.map((section) => {
          const Icon = section.icon;
          const active = state.settingsSection === section.id;
          return (
            <button
              key={section.id}
              className={active ? "settings-nav-row is-active" : "settings-nav-row"}
              type="button"
              onClick={() => actions().selectSettingsSection(section.id)}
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
