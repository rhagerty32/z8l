import { Check, Monitor, Moon, Pencil, Share, Sparkles, Sun, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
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
import { stepPersonItem } from "../personPopoverNav";
import { getBinding, type ShortcutBinding } from "../shortcuts";
import { THREAD_DENSITIES, THREAD_QUOTE_STYLES, THREAD_RUN_STYLES } from "../threadDisplay";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import lightIcon from "@app-icons/AppIconLight.png";
import darkIcon from "@app-icons/AppIconDark.png";
import clearIcon from "@app-icons/AppIconClear.png";
import { ShortcutKeys } from "./ShortcutHint";
import { ThreadDisplayPreview } from "./ThreadDisplayPreview";

const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const LEFT_BINDING: ShortcutBinding = { key: "arrowleft" };
const RIGHT_BINDING: ShortcutBinding = { key: "arrowright" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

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

const MOVE_KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"]);

function columnsIn(items: HTMLElement[]): number {
  if (items.length < 2) return 1;
  const top = items[0].offsetTop;
  let cols = 1;
  for (let i = 1; i < items.length; i += 1) {
    if (Math.abs(items[i].offsetTop - top) > 4) break;
    cols += 1;
  }
  return cols;
}

function stepThemeItem(items: HTMLElement[], current: number, key: string): number {
  if (items.length <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return items.length - 1;
  const cols = columnsIn(items);
  if (cols <= 1 || cols === items.length) return stepPersonItem(items.length, current, key);
  const index = current < 0 ? 0 : current;
  const row = Math.floor(index / cols);
  const col = index % cols;
  const rows = Math.ceil(items.length / cols);
  if (key === "ArrowRight" || key === "ArrowLeft") return stepPersonItem(items.length, current, key);
  const nextRow = key === "ArrowDown" ? (row + 1) % rows : (row - 1 + rows) % rows;
  return Math.min(items.length - 1, nextRow * cols + col);
}

export function SettingsTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  const trafficLights = useSyncExternalStore(
    subscribeTrafficLights,
    getShowTrafficLights,
    getShowTrafficLights,
  );
  const prefs = useAppPrefs();
  const paneRef = useRef<HTMLDivElement>(null);
  const [importing, setImporting] = useState(false);
  const [tokenEdits, setTokenEdits] = useState(0);
  const onTokenEditing = useCallback((on: boolean) => {
    setTokenEdits((count) => Math.max(0, count + (on ? 1 : -1)));
  }, []);
  const editing = importing || tokenEdits > 0;

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (!MOVE_KEYS.has(event.key)) return;

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || target.closest("input, textarea")) return;
    const group = target.closest<HTMLElement>("[data-theme-group]");
    if (!group || !paneRef.current?.contains(group)) return;
    const items = Array.from(group.querySelectorAll<HTMLElement>("[data-theme-item]")).filter(
      (item) => item.getAttribute("aria-hidden") !== "true",
    );
    if (items.length < 2) return;
    const current = items.indexOf(target.closest<HTMLElement>("[data-theme-item]") ?? target);
    if (current < 0) return;

    event.preventDefault();
    event.stopPropagation();
    const next = items[stepThemeItem(items, current, event.key)];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div
      ref={paneRef}
      className={editing ? "settings-theme is-editing" : "settings-theme"}
      onKeyDown={onPaneKeyDown}
    >
      <header className="settings-header">
        <div>
          <h2>Appearance</h2>
          <p>Color mode, sidebar theme, thread look, and window chrome on this device.</p>
        </div>
      </header>
      <div className="settings-body settings-theme-body">
        <AppearanceWell
          kicker="Color mode"
          note="Light, dark, or follow this computer. Sidebar theme still lives in the presets below."
        >
          <div className="color-mode-picker" role="radiogroup" aria-label="Color mode" data-theme-group="color-mode">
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
                  data-theme-item=""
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
        </AppearanceWell>

        <AppearanceWell
          kicker="Color theme"
          note="Presets or your own tokens. Colors follow the mode above."
        >
          <ColorThemeStudio onImportingChange={setImporting} onTokenEditing={onTokenEditing} />
        </AppearanceWell>

        <AppIconPicker />

        <AppearanceWell
          kicker="Window traffic lights"
          note="Show close, minimize, and zoom in the sidebar. Off hides all window buttons; quit with ⌘Q."
          extra={<PrefSwitch label="Window traffic lights" on={trafficLights} onChange={setShowTrafficLights} />}
        />

        <AppearanceWell
          kicker="Thread list"
          note="Unread threads can use a dot, a light background, bold text, or any mix. Presence from your theme colors the dot and the wash."
        >
          <div className="pref-control-stack" data-theme-group="unread">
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
        </AppearanceWell>

        <AppearanceWell
          wide
          kicker="Thread studio"
          note="Outgoing color, how runs sit, quotes, density, and how far a long message stays open."
        >
          <div className="settings-thread-studio">
            <div className="settings-thread-controls">
              <AppearanceBlock
                kicker="Your messages"
                note="You and teammates on the right use this color. Incoming stays gray. z8l is the default red."
              >
                <div className="pref-accents" role="radiogroup" aria-label="Outgoing accent" data-theme-group="accent">
                  {OUTGOING_ACCENTS.map((accent) => (
                    <button
                      key={accent.id}
                      className={prefs.outgoingAccent === accent.id ? "pref-accent is-active" : "pref-accent"}
                      type="button"
                      role="radio"
                      aria-checked={prefs.outgoingAccent === accent.id}
                      title={accent.title}
                      aria-label={accent.title}
                      data-theme-item=""
                      style={{ background: `#${accent.hex}` }}
                      onClick={() => patchAppPrefs({ outgoingAccent: accent.id as OutgoingAccent })}
                    />
                  ))}
                </div>
              </AppearanceBlock>

              <AppearanceBlock
                kicker="Thread layout"
                note="How consecutive messages from the same person sit in the chat."
              >
                <div className="pref-choice-grid is-triple" role="radiogroup" aria-label="Thread layout" data-theme-group="layout">
                  {THREAD_RUN_STYLES.map((option) => (
                    <button
                      key={option.id}
                      className={prefs.threadRunStyle === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"}
                      type="button"
                      role="radio"
                      aria-checked={prefs.threadRunStyle === option.id}
                      data-theme-item=""
                      onClick={() => patchAppPrefs({ threadRunStyle: option.id })}
                    >
                      {option.title}
                      <em>{option.detail}</em>
                    </button>
                  ))}
                </div>
                {prefs.threadRunStyle !== "digest" ? (
                  <div className="pref-control-stack">
                    <ToggleRow
                      label="Auto-collapse long same-sender runs"
                      on={prefs.threadAutoDigest}
                      onChange={(on) => patchAppPrefs({ threadAutoDigest: on })}
                    />
                  </div>
                ) : null}
              </AppearanceBlock>

              <AppearanceBlock
                kicker="Quotes and signatures"
                note="Quoted history stays collapsed until you open it. None hides quotes in the bubble. Signatures always live on the sender’s avatar and name. Find still expands a hit."
              >
                <div className="pref-choice-grid is-triple" role="radiogroup" aria-label="Quotes and signatures" data-theme-group="quotes">
                  {THREAD_QUOTE_STYLES.map((option) => (
                    <button
                      key={option.id}
                      className={prefs.threadQuoteStyle === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"}
                      type="button"
                      role="radio"
                      aria-checked={prefs.threadQuoteStyle === option.id}
                      data-theme-item=""
                      onClick={() => patchAppPrefs({ threadQuoteStyle: option.id })}
                    >
                      {option.title}
                      <em>{option.detail}</em>
                    </button>
                  ))}
                </div>
              </AppearanceBlock>

              <AppearanceBlock kicker="Thread density" note="Padding between bubbles. Compact is the default for mail bursts.">
                <div className="pref-segment" role="radiogroup" aria-label="Thread density" data-theme-group="density">
                  {THREAD_DENSITIES.map((option) => (
                    <button
                      key={option.id}
                      className={prefs.threadDensity === option.id ? "is-active" : undefined}
                      type="button"
                      role="radio"
                      aria-checked={prefs.threadDensity === option.id}
                      data-theme-item=""
                      onClick={() => patchAppPrefs({ threadDensity: option.id })}
                    >
                      {option.title}
                    </button>
                  ))}
                </div>
              </AppearanceBlock>

              <AppearanceBlock
                kicker="Messages"
                note="Long messages collapse in the thread. Click a collapsed message to open the full thing."
              >
                <div className="pref-segment" role="radiogroup" aria-label="Message preview length" data-theme-group="preview">
                  {PREVIEW_LENGTHS.map((option) => (
                    <button
                      key={option.id}
                      className={prefs.messagePreviewLength === option.id ? "is-active" : undefined}
                      type="button"
                      role="radio"
                      aria-checked={prefs.messagePreviewLength === option.id}
                      data-theme-item=""
                      onClick={() => patchAppPrefs({ messagePreviewLength: option.id as MessagePreviewLength })}
                    >
                      {option.title}
                    </button>
                  ))}
                </div>
              </AppearanceBlock>
            </div>
            <ThreadDisplayPreview />
          </div>
        </AppearanceWell>

        <AppearanceWell
          kicker="Panels"
          note={
            <>
              These are the defaults when z8l opens. You can still hide a panel from the toolbar. Inspector shortcut{" "}
              <ShortcutKeys binding={getBinding("toggleInspector")} />.
            </>
          }
        >
          <div className="pref-control-stack" data-theme-group="panels">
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
        </AppearanceWell>
      </div>
      <footer className="shortcut-hints">
        <span>
          click or
          <ShortcutKeys binding={ENTER_BINDING} />
          to activate
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE_BINDING} />
          cancel
        </span>
        <span>
          <ShortcutKeys binding={UP_BINDING} />
          <ShortcutKeys binding={DOWN_BINDING} />
          <ShortcutKeys binding={LEFT_BINDING} />
          <ShortcutKeys binding={RIGHT_BINDING} />
          move
        </span>
        <span>
          <ShortcutKeys binding={TAB_BINDING} />
          cycle
        </span>
      </footer>
    </div>
  );
}

function AppearanceWell({
  kicker,
  note,
  extra,
  wide,
  children,
}: {
  kicker: string;
  note?: ReactNode;
  extra?: ReactNode;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={wide ? "appearance-settings-well is-wide" : "appearance-settings-well"}>
      <section className="appearance-settings-section">
        <div className={extra ? "appearance-settings-section-head is-split" : "appearance-settings-section-head"}>
          <div>
            <span className="appearance-settings-kicker">{kicker}</span>
            {note ? <span className="appearance-settings-note">{note}</span> : null}
          </div>
          {extra}
        </div>
        {children}
      </section>
    </div>
  );
}

function AppearanceBlock({
  kicker,
  note,
  children,
}: {
  kicker: string;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <div className="appearance-settings-block">
      <div className="appearance-settings-section-head">
        <span className="appearance-settings-kicker">{kicker}</span>
        {note ? <span className="appearance-settings-note">{note}</span> : null}
      </div>
      {children}
    </div>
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

function ColorThemeStudio({
  onImportingChange,
  onTokenEditing,
}: {
  onImportingChange: (open: boolean) => void;
  onTokenEditing: (on: boolean) => void;
}) {
  const colorTheme = useSyncExternalStore(subscribeColorTheme, getColorTheme, getColorTheme);
  const scheme = useResolvedScheme();
  const colors = resolveColors(colorTheme, scheme);
  const [tab, setTab] = useState<"presets" | "custom">(colorTheme.presetId === "custom" ? "custom" : "presets");
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importValue, setImportValue] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onImportingChange(importOpen);
  }, [importOpen, onImportingChange]);

  const cancelImport = useCallback(() => {
    setImportOpen(false);
    setImportValue("");
    setImportError(null);
    queueMicrotask(() => importButtonRef.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!importOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input.theme-color-hex")) return;
      event.preventDefault();
      event.stopPropagation();
      cancelImport();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [importOpen, cancelImport]);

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
    <div className="color-theme-studio">
      <div className="theme-tabs" role="tablist" aria-label="Theme source" data-theme-group="theme-tabs">
        <button
          className={tab === "presets" ? "theme-tab is-active" : "theme-tab"}
          type="button"
          role="tab"
          aria-selected={tab === "presets"}
          data-theme-item=""
          onClick={() => setTab("presets")}
        >
          z8l themes
        </button>
        <button
          className={tab === "custom" ? "theme-tab is-active" : "theme-tab"}
          type="button"
          role="tab"
          aria-selected={tab === "custom"}
          data-theme-item=""
          onClick={() => setTab("custom")}
        >
          Custom theme
        </button>
      </div>

      {tab === "presets" ? (
        <div className="theme-preset-grid" role="listbox" aria-label="Theme presets" data-theme-group="presets">
          {COLOR_PRESETS.map((preset) => {
            const active = colorTheme.presetId === preset.id;
            const swatches = colorsForPreview(preset, scheme);
            return (
              <button
                key={preset.id}
                className={active ? "theme-preset is-active" : "theme-preset"}
                type="button"
                role="option"
                aria-selected={active}
                data-theme-item=""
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
          <div className="appearance-settings-section-head">
            <span className="appearance-settings-kicker">Theme colors</span>
            <span className="appearance-settings-note">These follow Color Mode. Edit the light set in Light, the dark set in Dark.</span>
          </div>
          <div className="theme-color-actions">
            <button className="ghost-chip" type="button" onClick={() => void share()}>
              <Share size={13} strokeWidth={1.75} aria-hidden />
              Share
            </button>
            <button
              ref={importButtonRef}
              className="ghost-chip"
              type="button"
              aria-expanded={importOpen}
              onClick={() => setImportOpen((open) => !open)}
            >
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
            <div className="theme-import-row" data-theme-import="">
              <input
                className="settings-text-input"
                value={importValue}
                placeholder="#111111,#2A2A2A,#5B9CFF,#A3A3A3"
                aria-label="Import theme colors"
                onChange={(event) => setImportValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyImport();
                  }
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
                onEditingChange={onTokenEditing}
              />
            ))}
          </div>
          <div className="pref-section-head theme-gradient-head">
            <div className="appearance-settings-section-head">
              <strong className="appearance-gradient-label">
                Window gradient
                <i className="theme-gradient-swatch" aria-hidden />
              </strong>
              <span className="appearance-settings-note">Blend System navigation and Selected items in the window chrome.</span>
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
  onEditingChange,
}: {
  token: ColorToken;
  label: string;
  detail: string;
  value: string;
  scheme: ColorScheme;
  onEditingChange: (on: boolean) => void;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const hexRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);

  const shown = editing ? draft : value;

  const commit = (raw: string) => {
    const parsed = parseHex(raw);
    if (parsed) setColorToken(token, parsed, scheme);
    else setDraft(value);
  };

  useEffect(() => {
    if (!editing) return;
    onEditingChangeRef.current(true);
    return () => onEditingChangeRef.current(false);
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const input = hexRef.current;
      if (!input || event.target !== input) return;
      event.preventDefault();
      event.stopPropagation();
      cancelRef.current = true;
      setDraft(value);
      const next = input.closest(".theme-color-field")?.querySelector<HTMLElement>(".theme-color-edit");
      setEditing(false);
      (next ?? input).focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing, value]);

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
          tabIndex={-1}
          value={value.toLowerCase()}
          aria-label={`${label} color`}
          onChange={(event) => setColorToken(token, event.target.value, scheme)}
        />
        <span className="theme-color-swatch" style={{ background: value }} onClick={() => pickerRef.current?.click()} />
        <input
          ref={hexRef}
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
            const cancelled = cancelRef.current;
            cancelRef.current = false;
            setEditing(false);
            if (cancelled) {
              setDraft(value);
              return;
            }
            commit(draft);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit(draft);
              const next = event.currentTarget.closest(".theme-color-field")?.querySelector<HTMLElement>(".theme-color-edit");
              next?.focus();
            }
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
    <AppearanceWell
      kicker="App icon"
      note="Light, Dark, and Clear are rendered from the Icon Composer file. This only changes the Dock icon while z8l is running."
    >
      <div className="app-icon-picker" role="radiogroup" aria-label="App icon" data-theme-group="app-icon">
        {APP_ICONS.map((option) => {
          const active = appIcon === option.id;
          return (
            <button
              key={option.id}
              className={active ? "app-icon-option is-active" : "app-icon-option"}
              type="button"
              role="radio"
              aria-checked={active}
              title={`Use the ${option.label.toLowerCase()} app icon in the Dock`}
              data-theme-item=""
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
    </AppearanceWell>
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
      data-theme-item=""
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
