import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getShowTrafficLights,
  setShowTrafficLights,
  subscribeTrafficLights,
} from "../chrome";
import { desktopAPI, type AppIconStyle } from "../desktopApi";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import lightIcon from "@app-icons/AppIconLight.png";
import darkIcon from "@app-icons/AppIconDark.png";
import clearIcon from "@app-icons/AppIconClear.png";

const APP_ICONS: { id: AppIconStyle; label: string; src: string }[] = [
  { id: "light", label: "Light", src: lightIcon },
  { id: "dark", label: "Dark", src: darkIcon },
  { id: "clear", label: "Clear", src: clearIcon },
];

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
          <h2>Appearance</h2>
          <p>Theme, Dock icon, and window chrome on this device.</p>
        </div>
      </header>
      <div className="settings-body">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Theme</strong>
            <span>Match your system or pick a fixed look.</span>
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

        <AppIconPicker />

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

function AppIconPicker() {
  const [appIcon, setAppIcon] = useState<AppIconStyle>("light");
  const api = desktopAPI();

  useEffect(() => {
    void api?.appIcon?.().then((style) => {
      if (style) setAppIcon(style);
    });
  }, [api]);

  return (
    <div className="settings-field">
      <div className="settings-field-label">
        <strong>App icon</strong>
        <span>
          Light, Dark, and Clear are rendered from the Icon Composer file. This only changes the Dock icon while z8l is
          running.
        </span>
      </div>
      <div className="app-icon-picker">
        {APP_ICONS.map((option) => {
          const active = appIcon === option.id;
          return (
            <button
              key={option.id}
              className={active ? "app-icon-option is-active" : "app-icon-option"}
              type="button"
              title={`Use the ${option.label.toLowerCase()} app icon in the Dock`}
              onClick={() => {
                setAppIcon(option.id);
                void api?.setAppIcon?.(option.id);
              }}
            >
              <img src={option.src} alt="" width={72} height={72} />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
