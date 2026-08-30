import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import {
  getShowTrafficLights,
  setShowTrafficLights,
  subscribeTrafficLights,
} from "../chrome";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";

const OPTIONS: { id: Theme; label: string; icon: typeof Sun }[] = [
  { id: "system", label: "System", icon: Monitor },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

export function SettingsTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  const trafficLights = useSyncExternalStore(
    subscribeTrafficLights,
    getShowTrafficLights,
    getShowTrafficLights,
  );

  return (
    <>
      <header className="settings-header">
      <div>
        <h2>Theme</h2>
        <p>Choose how z8l looks on this device.</p>
      </div>
    </header>
    <div className="settings-body">
      <div className="settings-field">
        <div className="settings-field-label">
          <strong>Appearance</strong>
          <span>Match your system or pick a fixed theme.</span>
        </div>
        <div className="theme-picker">
          {OPTIONS.map((option) => {
            const Icon = option.icon;
            const active = theme === option.id;
            return (
              <button
                key={option.id}
                className={active ? "theme-option is-active" : "theme-option"}
                type="button"
                onClick={() => setTheme(option.id)}
              >
                <Icon size={16} strokeWidth={1.75} aria-hidden />
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="settings-field">
        <div className="settings-field-label">
          <strong>Window traffic lights</strong>
          <span>Show close, minimize, and zoom in the sidebar. Off hides all window buttons; quit with ⌘Q.</span>
        </div>
        <div className="theme-picker">
          <button
            className={trafficLights ? "theme-option is-active" : "theme-option"}
            type="button"
            onClick={() => setShowTrafficLights(true)}
          >
            On
          </button>
          <button
            className={!trafficLights ? "theme-option is-active" : "theme-option"}
            type="button"
            onClick={() => setShowTrafficLights(false)}
          >
            Off
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
