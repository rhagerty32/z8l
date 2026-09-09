import { Check, Monitor, Moon, Pencil, Share, Sparkles, Sun, Upload } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  OUTGOING_ACCENTS,
  PREVIEW_LENGTHS,
  patchAppPrefs,
  useAppPrefs,
  type MessagePreviewLength,
  type OutgoingAccent,
} from "../appPrefs";
import {
  COLOR_PRESETS,
  COLOR_TOKENS,
  applyImportedColors,
  formatThemeExport,
  getColorTheme,
  parseHex,
  parseThemeExport,
  resolveColors,
  schemeFromMode,
  setColorPreset,
  setColorToken,
  setWindowGradient,
  subscribeColorTheme,
  surpriseColors,
  tintedFieldBackground,
  type ColorScheme,
  type ColorToken,
  type ThemeColors,
} from "../colorTheme";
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
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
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
          <p>Color mode, sidebar theme, thread look, and window chrome on this device.</p>
        </div>
      </header>
      <div className="settings-body settings-theme-body">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Color mode</strong>
            <span>Light, dark, or follow this computer. Sidebar theme still lives in the presets below.</span>
          </div>
          <div className="color-mode-picker" role="radiogroup" aria-label="Color mode">
            {OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = theme === option.id;
              return (
                <button
                  key={option.id}
                  className={active ? "color-mode-card is-active" : "color-mode-card"}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTheme(option.id)}
                >
                  <ColorModeThumb mode={option.id} />
                  <span className="color-mode-meta">
                    <Icon size={14} strokeWidth={1.75} aria-hidden />
                    {option.label}
                    {active ? <Check size={12} strokeWidth={2.4} aria-hidden /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <ColorThemeStudio />

        <AppIconPicker />

        <div className="settings-field">
          <div className="pref-section-head">
            <div className="settings-field-label">
              <strong>Window traffic lights</strong>
              <span>Show close, minimize, and zoom in the sidebar. Off hides all window buttons; quit with ⌘Q.</span>
            </div>
            <PrefSwitch label="Window traffic lights" on={trafficLights} onChange={setShowTrafficLights} />
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Thread list</strong>
            <span>Unread threads can use a dot, a light background, bold text, or any mix. Presence from your theme colors the dot and the wash.</span>
          </div>
          <div className="pref-control-stack">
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
              <div className="pref-choice-grid is-triple">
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
                <span>Quoted history stays collapsed until you open it. None hides quotes in the bubble. Signatures always live on the sender’s avatar and name. Find still expands a hit.</span>
              </div>
              <div className="pref-choice-grid is-triple">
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
              <div className="pref-segment" role="radiogroup" aria-label="Thread density">
                {THREAD_DENSITIES.map((option) => (
                  <button
                    key={option.id}
                    className={prefs.threadDensity === option.id ? "is-active" : undefined}
                    type="button"
                    role="radio"
                    aria-checked={prefs.threadDensity === option.id}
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
              <div className="pref-segment" role="radiogroup" aria-label="Message preview length">
                {PREVIEW_LENGTHS.map((option) => (
                  <button
                    key={option.id}
                    className={prefs.messagePreviewLength === option.id ? "is-active" : undefined}
                    type="button"
                    role="radio"
                    aria-checked={prefs.messagePreviewLength === option.id}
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
          <div className="pref-control-stack">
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
      </div>
    </>
  );
}

function useResolvedScheme(): ColorScheme {
  const mode = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  const systemLight = useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia("(prefers-color-scheme: light)");
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => window.matchMedia("(prefers-color-scheme: light)").matches,
    () => false,
  );
  return mode === "system" ? (systemLight ? "light" : "dark") : schemeFromMode(mode);
}

function ColorThemeStudio() {
  const colorTheme = useSyncExternalStore(subscribeColorTheme, getColorTheme, getColorTheme);
  const scheme = useResolvedScheme();
  const colors = resolveColors(colorTheme, scheme);
  const [tab, setTab] = useState<"presets" | "custom">(colorTheme.presetId === "custom" ? "custom" : "presets");
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importValue, setImportValue] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const share = async () => {
    const payload = formatThemeExport(colors);
    try {
      await navigator.clipboard.writeText(payload);
      setShareNote("Copied");
    } catch {
      setShareNote(payload);
    }
    window.setTimeout(() => setShareNote(null), 2400);
  };

  const applyImport = () => {
    const parsed = parseThemeExport(importValue);
    if (!parsed) {
      setImportError("Use four hex colors, like #111111,#2A2A2A,#5B9CFF,#A3A3A3");
      return;
    }
    applyImportedColors(parsed);
    setImportError(null);
    setImportOpen(false);
    setImportValue("");
    setTab("custom");
  };

  return (
    <div className="settings-field color-theme-studio">
      <div className="theme-tabs" role="tablist" aria-label="Theme source">
        <button
          className={tab === "presets" ? "theme-tab is-active" : "theme-tab"}
          type="button"
          role="tab"
          aria-selected={tab === "presets"}
          onClick={() => setTab("presets")}
        >
          z8l themes
        </button>
        <button
          className={tab === "custom" ? "theme-tab is-active" : "theme-tab"}
          type="button"
          role="tab"
          aria-selected={tab === "custom"}
          onClick={() => setTab("custom")}
        >
          Custom theme
        </button>
      </div>

      {tab === "presets" ? (
        <div className="theme-preset-grid">
          {COLOR_PRESETS.map((preset) => {
            const active = colorTheme.presetId === preset.id;
            const swatches = colorsForPreview(preset, scheme);
            return (
              <button
                key={preset.id}
                className={active ? "theme-preset is-active" : "theme-preset"}
                type="button"
                onClick={() => setColorPreset(preset.id)}
              >
                <span className="theme-preset-swatches" aria-hidden>
                  <i style={{ background: swatches[0] }} />
                  <i style={{ background: swatches[1] }} />
                  <i style={{ background: swatches[2] }} />
                  <i style={{ background: swatches[3] }} />
                </span>
                <strong>{preset.name}</strong>
                <em>{preset.purpose}</em>
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <div className="settings-field-label">
            <strong>Theme colors</strong>
            <span>These follow Color Mode. Edit the light set in Light, the dark set in Dark.</span>
          </div>
          <div className="theme-color-actions">
            <button className="ghost-chip" type="button" onClick={() => void share()}>
              <Share size={13} strokeWidth={1.75} aria-hidden />
              Share
            </button>
            <button className="ghost-chip" type="button" onClick={() => setImportOpen((open) => !open)}>
              <Upload size={13} strokeWidth={1.75} aria-hidden />
              Import
            </button>
            <button
              className="ghost-chip"
              type="button"
              onClick={() => {
                surpriseColors();
                setTab("custom");
              }}
            >
              <Sparkles size={13} strokeWidth={1.75} aria-hidden />
              Surprise me
            </button>
            {shareNote ? <span className="theme-color-note">{shareNote}</span> : null}
          </div>
          {importOpen ? (
            <div className="theme-import-row">
              <input
                className="settings-text-input"
                value={importValue}
                placeholder="#111111,#2A2A2A,#5B9CFF,#A3A3A3"
                onChange={(event) => setImportValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") applyImport();
                }}
              />
              <button className="settings-save" type="button" onClick={applyImport}>
                Apply
              </button>
              {importError ? <span className="theme-color-note is-error">{importError}</span> : null}
            </div>
          ) : null}
          <div className="theme-color-grid">
            {COLOR_TOKENS.map((token) => (
              <ColorField
                key={`${scheme}-${token.id}`}
                token={token.id}
                label={token.label}
                detail={token.detail}
                value={colors[token.id]}
                scheme={scheme}
              />
            ))}
          </div>
          <div className="pref-section-head theme-gradient-head">
            <div className="settings-field-label">
              <strong>
                Window gradient
                <i className="theme-gradient-swatch" aria-hidden />
              </strong>
              <span>Blend System navigation and Selected items in the window chrome.</span>
            </div>
            <PrefSwitch
              label="Window gradient"
              on={colorTheme.windowGradient}
              onChange={setWindowGradient}
            />
          </div>
        </>
      )}
    </div>
  );
}

function colorsForPreview(
  preset: { light: ThemeColors; dark: ThemeColors },
  scheme: ColorScheme,
): string[] {
  const colors = preset[scheme];
  return [colors.navigation, colors.selected, colors.presence, colors.notifications];
}

function ColorField({
  token,
  label,
  detail,
  value,
  scheme,
}: {
  token: ColorToken;
  label: string;
  detail: string;
  value: string;
  scheme: ColorScheme;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);

  const shown = editing ? draft : value;

  const commit = (raw: string) => {
    const parsed = parseHex(raw);
    if (parsed) setColorToken(token, parsed, scheme);
    else setDraft(value);
  };

  return (
    <div className="theme-color-item">
      <span className="theme-color-label">
        {label}
        <em>{detail}</em>
      </span>
      <div className="theme-color-field" style={{ background: tintedFieldBackground(value) }}>
        <input
          ref={pickerRef}
          className="theme-color-native"
          type="color"
          value={value.toLowerCase()}
          aria-label={`${label} color`}
          onChange={(event) => setColorToken(token, event.target.value, scheme)}
        />
        <span className="theme-color-swatch" style={{ background: value }} onClick={() => pickerRef.current?.click()} />
        <input
          className="theme-color-hex"
          value={shown}
          spellCheck={false}
          aria-label={`${label} hex`}
          onFocus={() => {
            setDraft(value);
            setEditing(true);
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            setEditing(false);
            commit(draft);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit(draft);
          }}
        />
        <button
          className="theme-color-edit"
          type="button"
          aria-label={`Pick ${label}`}
          onClick={() => pickerRef.current?.click()}
        >
          <Pencil size={14} strokeWidth={1.75} />
        </button>
      </div>
    </div>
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

function ColorModeThumb({ mode }: { mode: Theme }) {
  return (
    <span className={`color-mode-thumb is-${mode}`} aria-hidden>
      <span className="color-mode-thumb-bar">
        <i />
        <i />
        <i />
      </span>
      <span className="color-mode-thumb-panes">
        <i className="is-nav" />
        <i className="is-list" />
        <i className="is-thread" />
      </span>
    </span>
  );
}

function PrefSwitch({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      className={on ? "pref-switch is-on" : "pref-switch"}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    />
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
      <PrefSwitch label={label} on={on} onChange={onChange} />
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
  };
}) {
  const colorTheme = useSyncExternalStore(subscribeColorTheme, getColorTheme, getColorTheme);
  const hex = resolveColors(colorTheme).presence;
  return (
    <div className="unread-preview-well" aria-label="Unread thread preview">
      <div
        className="unread-preview"
        style={{
          background: prefs.unreadShowBackground ? `${hex}38` : "transparent",
          fontWeight: prefs.unreadBold ? 620 : 400,
        }}
      >
        <div className="conv-top">
          {prefs.unreadShowDot ? <span className="unread-dot" style={{ background: hex, opacity: 1 }} /> : null}
          <span className="conv-title">Revenue share split</span>
          <span className="conv-time">12:24 PM</span>
        </div>
        <div className="conv-snippet">Ashley Foggett: Thank you for the quick response.</div>
      </div>
      <div className="unread-preview is-read">
        <div className="conv-top">
          <span className="conv-title">Q4 offsite rooms</span>
          <span className="conv-time">11:02 AM</span>
        </div>
        <div className="conv-snippet">Maya Chen: Can we lock the rooms by Friday?</div>
      </div>
    </div>
  );
}
