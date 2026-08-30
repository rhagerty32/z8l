import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  OUTGOING_ACCENTS,
  PREVIEW_LENGTHS,
  UNREAD_ACCENTS,
  patchAppPrefs,
  useAppPrefs,
  type MessagePreviewLength,
  type OutgoingAccent,
  type UnreadAccent,
} from "../appPrefs";
import {
  getShowTrafficLights,
  setShowTrafficLights,
  subscribeTrafficLights,
} from "../chrome";
import { desktopAPI, type AppIconStyle } from "../desktopApi";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { THREAD_DENSITIES, THREAD_QUOTE_STYLES, THREAD_RUN_STYLES } from "../threadDisplay";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import lightIcon from "@app-icons/AppIconLight.png";
import darkIcon from "@app-icons/AppIconDark.png";
import clearIcon from "@app-icons/AppIconClear.png";
import { ThreadDisplayPreview } from "./ThreadDisplayPreview";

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
  const prefs = useAppPrefs();

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Appearance</h2>
          <p>Theme, thread look, message color, and window chrome on this device.</p>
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

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Thread list</strong>
            <span>Unread threads can use a dot, a light background, bold text, or any mix. The accent colors the dot and the background.</span>
          </div>
          <ToggleRow
            label="Unread dot"
            on={prefs.unreadShowDot}
            onChange={(on) => patchAppPrefs({ unreadShowDot: on })}
          />
          <ToggleRow
            label="Unread background"
            on={prefs.unreadShowBackground}
            onChange={(on) => patchAppPrefs({ unreadShowBackground: on })}
          />
          <ToggleRow
            label="Bold unread text"
            on={prefs.unreadBold}
            onChange={(on) => patchAppPrefs({ unreadBold: on })}
          />
          <div className="pref-accent-row">
            <span>Accent</span>
            <div className="pref-accents">
              {UNREAD_ACCENTS.map((accent) => (
                <button
                  key={accent.id}
                  className={prefs.unreadAccent === accent.id ? "pref-accent is-active" : "pref-accent"}
                  type="button"
                  title={accent.title}
                  aria-label={accent.title}
                  style={{ background: `#${accent.hex}` }}
                  onClick={() => patchAppPrefs({ unreadAccent: accent.id as UnreadAccent })}
                />
              ))}
            </div>
          </div>
          <UnreadPreview prefs={prefs} />
        </div>

        <div className="settings-thread-studio">
          <div className="settings-thread-controls">
            <div className="settings-field">
              <div className="settings-field-label">
                <strong>Your messages</strong>
                <span>You and teammates on the right use this color. Incoming stays gray. z8l is the default red.</span>
              </div>
              <div className="pref-accent-row">
                <div className="pref-accents">
                  {OUTGOING_ACCENTS.map((accent) => (
                    <button
                      key={accent.id}
                      className={prefs.outgoingAccent === accent.id ? "pref-accent is-active" : "pref-accent"}
                      type="button"
                      title={accent.title}
                      aria-label={accent.title}
                      style={{ background: `#${accent.hex}` }}
                      onClick={() => patchAppPrefs({ outgoingAccent: accent.id as OutgoingAccent })}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="settings-field">
              <div className="settings-field-label">
                <strong>Thread layout</strong>
                <span>How consecutive messages from the same person sit in the chat.</span>
              </div>
              <div className="theme-picker pref-choice-grid">
                {THREAD_RUN_STYLES.map((option) => (
                  <button
                    key={option.id}
                    className={prefs.threadRunStyle === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"}
                    type="button"
                    onClick={() => patchAppPrefs({ threadRunStyle: option.id })}
                  >
                    {option.title}
                    <em>{option.detail}</em>
                  </button>
                ))}
              </div>
              {prefs.threadRunStyle !== "digest" ? (
                <ToggleRow
                  label="Auto-collapse long same-sender runs"
                  on={prefs.threadAutoDigest}
                  onChange={(on) => patchAppPrefs({ threadAutoDigest: on })}
                />
              ) : null}
            </div>

            <div className="settings-field">
              <div className="settings-field-label">
                <strong>Quotes and signatures</strong>
                <span>Quoted history stays collapsed until you open it. None hides quotes in the bubble. Signatures always live on the sender’s avatar and name. Find in thread still expands a hit.</span>
              </div>
              <div className="theme-picker pref-choice-grid">
                {THREAD_QUOTE_STYLES.map((option) => (
                  <button
                    key={option.id}
                    className={prefs.threadQuoteStyle === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"}
                    type="button"
                    onClick={() => patchAppPrefs({ threadQuoteStyle: option.id })}
                  >
                    {option.title}
                    <em>{option.detail}</em>
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-field">
              <div className="settings-field-label">
                <strong>Thread density</strong>
                <span>Padding between bubbles. Compact is the default for mail bursts.</span>
              </div>
              <div className="theme-picker pref-chip-row">
                {THREAD_DENSITIES.map((option) => (
                  <button
                    key={option.id}
                    className={prefs.threadDensity === option.id ? "theme-option is-active" : "theme-option"}
                    type="button"
                    onClick={() => patchAppPrefs({ threadDensity: option.id })}
                  >
                    {option.title}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-field">
              <div className="settings-field-label">
                <strong>Messages</strong>
                <span>Long messages collapse in the thread. Click a collapsed message to open the full thing.</span>
              </div>
              <div className="theme-picker pref-chip-row">
                {PREVIEW_LENGTHS.map((option) => (
                  <button
                    key={option.id}
                    className={prefs.messagePreviewLength === option.id ? "theme-option is-active" : "theme-option"}
                    type="button"
                    onClick={() => patchAppPrefs({ messagePreviewLength: option.id as MessagePreviewLength })}
                  >
                    {option.title}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <ThreadDisplayPreview />
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Panels</strong>
            <span>
              These are the defaults when z8l opens. You can still hide a panel from the toolbar. Inspector shortcut{" "}
              {formatShortcutLabel(getBinding("toggleInspector"))}.
            </span>
          </div>
          <ToggleRow
            label="Sidebar"
            on={prefs.sidebarOpen}
            onChange={(on) => patchAppPrefs({ sidebarOpen: on })}
          />
          <ToggleRow
            label="Conversation list"
            on={prefs.conversationListOpen}
            onChange={(on) => patchAppPrefs({ conversationListOpen: on })}
          />
          <ToggleRow
            label="Inspector"
            on={prefs.inspectorOpen}
            onChange={(on) => patchAppPrefs({ inspectorOpen: on })}
          />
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

function ToggleRow({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="pref-toggle-row">
      <span>{label}</span>
      <div className="theme-picker">
        <button className={on ? "theme-option is-active" : "theme-option"} type="button" onClick={() => onChange(true)}>
          On
        </button>
        <button className={!on ? "theme-option is-active" : "theme-option"} type="button" onClick={() => onChange(false)}>
          Off
        </button>
      </div>
    </div>
  );
}

function UnreadPreview({
  prefs,
}: {
  prefs: {
    unreadShowDot: boolean;
    unreadShowBackground: boolean;
    unreadBold: boolean;
    unreadAccent: UnreadAccent;
  };
}) {
  const hex = UNREAD_ACCENTS.find((item) => item.id === prefs.unreadAccent)?.hex ?? "5B9CFF";
  return (
    <div
      className="unread-preview"
      style={{
        background: prefs.unreadShowBackground ? `#${hex}38` : "var(--hover)",
        fontWeight: prefs.unreadBold ? 620 : 400,
      }}
      aria-label="Unread thread preview"
    >
      <div className="conv-top">
        {prefs.unreadShowDot ? <span className="unread-dot" style={{ background: `#${hex}`, opacity: 1 }} /> : null}
        <span className="conv-title">Revenue share split</span>
        <span className="conv-time">12:24 PM</span>
      </div>
      <div className="conv-snippet">Ashley Foggett: Thank you for the quick response.</div>
    </div>
  );
}
