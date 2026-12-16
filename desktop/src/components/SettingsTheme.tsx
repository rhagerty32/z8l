import { Check, Info, Monitor, Moon, Pencil, Share, Sparkles, Sun, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  OUTGOING_ACCENTS,
  PREVIEW_LENGTHS,
  patchAppPrefs,
  useAppPrefs,
  type MessagePreviewLength,
  type OutgoingAccent,
} from "../appPrefs";
import { formatShortcut, useShortcutBindings } from "../shortcuts";
import {
  autoSwitchPaused,
  VERTICAL_LAYOUT,
  type LayoutMode,
  type LayoutTrigger,
} from "../verticalLayout";
import { actions } from "../store";
import { currentVerticalOn } from "../verticalSession";
import { settingsFindId } from "../settingsKeyboard";
import {
  COLOR_PRESETS,
  COLOR_TOKENS,
  applyImportedColors,
  formatThemeExport,
  getColorTheme,
  hexToHsl,
  hslToHex,
  parseHex,
  parseThemeExport,
  resolveColors,
  schemeFromMode,
  setColorPreset,
  setColorToken,
  setWindowGradient,
  subscribeColorTheme,
  surpriseColors,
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
import { THREAD_DENSITIES, THREAD_RUN_STYLES } from "../threadDisplay";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import systemIcon from "../assets/app-icons/picker/system.png";
import lightIcon from "../assets/app-icons/picker/light.png";
import darkIcon from "../assets/app-icons/picker/dark.png";
import clearLightIcon from "../assets/app-icons/picker/clear-light.png";
import clearDarkIcon from "../assets/app-icons/picker/clear-dark.png";
import { ThreadDisplayPreview } from "./ThreadDisplayPreview";

const APP_ICONS: { id: AppIconStyle; label: string; src: string }[] = [
  // System shows the Light and Dark pair: the real icon follows the Mac's icon style.
  { id: "system", label: "System", src: systemIcon },
  { id: "light", label: "Light", src: lightIcon },
  { id: "dark", label: "Dark", src: darkIcon },
  // Clear has a Light and a Dark version; the tile shows the one this Mac uses (see AppIconPicker).
  { id: "clear", label: "Clear", src: clearLightIcon },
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
          <p>Color mode, layout, sidebar theme, thread look, and window chrome on this device. Inbox rows live in Threads.</p>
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
                    <Check className={active ? "color-mode-check" : "color-mode-check is-off"} size={12} strokeWidth={2.4} aria-hidden />
                  </span>
                </button>
              );
            })}
          </div>
        </AppearanceWell>

        <LayoutWell />

        <AppearanceWell
          kicker="Color theme"
          note="Presets or your own tokens. Colors follow the mode above."
        >
          <ColorThemeStudio onImportingChange={setImporting} onTokenEditing={onTokenEditing} />
        </AppearanceWell>

        <AppIconPicker />

        <AppearanceWell
          kicker="Window traffic lights"
          note="Show close, minimize, and zoom in the sidebar. Off hides all window buttons."
          extra={<PrefSwitch label="Window traffic lights" on={trafficLights} onChange={setShowTrafficLights} />}
        />

        <AppearanceWell
          kicker="Profile pictures"
          note="When someone has no photo, their site icon is the picture. On, that icon fills the circle. Off, it sits in the middle."
          extra={
            <PrefSwitch
              label="Site icon fills the circle"
              on={prefs.avatarMarkFill}
              onChange={(on) => patchAppPrefs({ avatarMarkFill: on })}
            />
          }
        />

        <AppearanceWell
          wide
          kicker="Thread studio"
          note="Outgoing color, how runs sit, quotes, density, and how far a long message stays open."
        >
          <div className="settings-thread-studio">
            <div className="settings-thread-controls">
              <AppearanceBlock
                kicker="Your messages"
                note="You and teammates on the right use this color. Incoming stays gray. z8l is moss."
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
            "These are the defaults when z8l opens. You can still hide a panel from the toolbar."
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
    </div>
  );
}

const LAYOUT_MODE_OPTIONS: { id: LayoutMode; label: string; note: string; tag?: string }[] = [
  { id: "horizontal", label: "Horizontal", note: "List beside the thread." },
  { id: "vertical", label: "Vertical", note: "List above the thread." },
  { id: "single", label: "Single pane", note: "List, then thread, at full width.", tag: "New" },
];

const AUTO_SWITCH_OPTIONS: { id: LayoutTrigger; label: string; note: string }[] = [
  { id: "display", label: "Auto", note: "Follows the display this window is on." },
  { id: "width", label: "Window width", note: "On while the window is narrow enough." },
  { id: "manual", label: "Shortcut", note: "Stays until you switch it." },
];

function LayoutWell() {
  const prefs = useAppPrefs();
  const bindings = useShortcutBindings();
  const chord = formatShortcut(bindings.toggleVerticalLayout);
  const switchPaused = autoSwitchPaused(prefs.layoutMode);
  return (
    <AppearanceWell
      kicker="Layout"
      note="Horizontal keeps the list beside the thread. Vertical stacks the sidebar and list above the thread. Single pane shows the list or the thread, one at a time, at full width."
    >
      <div className="layout-mode-picker" role="radiogroup" aria-label="Layout mode" data-theme-group="layout-mode">
        {LAYOUT_MODE_OPTIONS.map((option) => {
          const active = prefs.layoutMode === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              data-theme-item=""
              className={active ? "layout-mode-card is-active" : "layout-mode-card"}
              onClick={() => {
                patchAppPrefs({ layoutMode: option.id });
                if (option.id === "single") actions().backToMailboxList();
              }}
            >
              <LayoutModeDiagram mode={option.id} />
              <span className="layout-mode-copy">
                <span className="layout-mode-label">
                  {option.label}
                  {active && option.tag ? <span className="layout-mode-tag">{option.tag}</span> : null}
                  <span className="layout-mode-label-spacer" aria-hidden />
                  {active ? <Check size={12} strokeWidth={2.4} aria-hidden /> : null}
                </span>
                <span className="layout-mode-note">{option.note}</span>
              </span>
            </button>
          );
        })}
      </div>
      {prefs.layoutMode === "single" ? (
        <div className="layout-single-help">
          <div className="layout-single-help-head">
            <Info size={14} strokeWidth={2} aria-hidden />
            <h4>How Single pane works</h4>
          </div>
          <LayoutHelpLine keys={["Enter"]} text="Opening a thread replaces the list at full width, with a 720 px reading column." />
          <LayoutHelpLine
            keys={["Esc"]}
            text="← Back or Esc returns to the list at the same scroll position and focus row."
          />
          <LayoutHelpLine keys={["J", "K"]} text="Step to the next or previous thread without going back to the list." />
        </div>
      ) : null}
      <div
        className={switchPaused ? "layout-auto-switch is-paused" : "layout-auto-switch"}
        aria-disabled={switchPaused}
      >
        <div className="layout-auto-switch-row">
          <div className="layout-auto-switch-copy">
            <h4 className="layout-auto-switch-kicker">Switch to Vertical</h4>
            <p className="layout-auto-switch-note">
              {switchPaused
                ? "Paused while Single pane is on. Auto, Window width and Shortcut only flip Horizontal ↔ Vertical."
                : "When Horizontal is on, choose how the app switches to Vertical."}
            </p>
            {switchPaused ? null : prefs.layoutTrigger === "width" ? (
              <BreakpointSlider value={prefs.layoutWidthBreakpoint} />
            ) : null}
            {switchPaused ? null : prefs.layoutTrigger === "manual" ? (
              <p className="layout-shortcut-note">
                {chord ? <>Press {chord} to switch. </> : null}
                Change the keys in Shortcuts. The View menu shows a check while vertical layout is on.
              </p>
            ) : null}
          </div>
          <div
            className="pref-segment layout-trigger-segment"
            role="radiogroup"
            aria-label="Switch to Vertical"
            data-theme-group="layout-switch"
          >
            {AUTO_SWITCH_OPTIONS.map((option) => {
              const active = prefs.layoutTrigger === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={switchPaused}
                  data-theme-item=""
                  className={active ? "is-active" : undefined}
                  onClick={() => {
                    if (switchPaused) return;
                    if (option.id === "manual") {
                      patchAppPrefs({ layoutTrigger: "manual", layoutManualVertical: currentVerticalOn() });
                      return;
                    }
                    patchAppPrefs({ layoutTrigger: option.id });
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </AppearanceWell>
  );
}

function BreakpointSlider({ value }: { value: number }) {
  const min = VERTICAL_LAYOUT.breakpointMin;
  const max = VERTICAL_LAYOUT.breakpointMax;
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <label className="layout-breakpoint">
      <span className="layout-breakpoint-head">
        <span>Vertical below</span>
        <strong>{value.toLocaleString()} px</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={10}
        value={value}
        style={{ "--breakpoint-fill": `${fill}%` } as CSSProperties}
        aria-valuetext={`${value} pixels`}
        onChange={(event) => patchAppPrefs({ layoutWidthBreakpoint: Number(event.target.value) })}
      />
      <span className="layout-breakpoint-scale" aria-hidden>
        <span>{min.toLocaleString()}</span>
        <span>{max.toLocaleString()}</span>
      </span>
    </label>
  );
}

function LayoutHelpLine({ keys, text }: { keys: string[]; text: string }) {
  return (
    <div className="layout-single-help-line">
      <span className="layout-single-help-keys">
        {keys.map((key) => (
          <span key={key} className="shortcut-keycap layout-single-help-key">
            {key}
          </span>
        ))}
      </span>
      <p>{text}</p>
    </div>
  );
}

function LayoutModeDiagram({ mode }: { mode: LayoutMode }) {
  if (mode === "vertical") {
    return (
      <span className="layout-diagram is-vertical" aria-hidden>
        <span className="layout-diagram-top">
          <span className="layout-diagram-sidebar" />
          <span className="layout-diagram-list" />
        </span>
        <span className="layout-diagram-thread" />
      </span>
    );
  }
  if (mode === "single") {
    return (
      <span className="layout-diagram is-single" aria-hidden>
        <span className="layout-diagram-sidebar" />
        <span className="layout-diagram-single-list">
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} className="layout-diagram-row-line">
              <span className="layout-diagram-who" />
              <span className="layout-diagram-subject" />
            </span>
          ))}
        </span>
      </span>
    );
  }
  return (
    <span className="layout-diagram is-horizontal" aria-hidden>
      <span className="layout-diagram-sidebar" />
      <span className="layout-diagram-list" />
      <span className="layout-diagram-thread" />
    </span>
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
    <section
      className={wide ? "appearance-settings-well is-wide" : "appearance-settings-well"}
      data-settings-find={settingsFindId(kicker)}
    >
      <div className={extra ? "appearance-settings-section-head is-split" : "appearance-settings-section-head"}>
        <div>
          <h3 className="appearance-settings-kicker">{kicker}</h3>
          {note ? <p className="appearance-settings-note">{note}</p> : null}
        </div>
        {extra}
      </div>
      {children}
    </section>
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
          {kicker ? <h4 className="appearance-settings-kicker is-sub">{kicker}</h4> : null}
          {note ? <p className="appearance-settings-note">{note}</p> : null}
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
            <h4 className="appearance-settings-kicker is-sub">Theme colors</h4>
            <p className="appearance-settings-note">These follow Color Mode. Edit the light set in Light, the dark set in Dark.</p>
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
  const swatchRef = useRef<HTMLButtonElement>(null);
  const hexRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);

  const shown = editing ? draft : value;

  const commit = (raw: string) => {
    const parsed = parseHex(raw);
    if (parsed) setColorToken(token, parsed, scheme);
    else setDraft(value);
  };

  useEffect(() => {
    if (!editing && !open) return;
    onEditingChangeRef.current(true);
    return () => onEditingChangeRef.current(false);
  }, [editing, open]);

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
      <div className="theme-color-field" data-color-dial-anchor="">
        <button
          ref={swatchRef}
          className={open ? "theme-color-swatch is-open" : "theme-color-swatch"}
          type="button"
          style={{ background: value, color: value }}
          aria-label={`${label} color`}
          aria-expanded={open}
          onClick={() => setOpen((next) => !next)}
        />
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
          aria-expanded={open}
          onClick={() => setOpen((next) => !next)}
        >
          <Pencil size={14} strokeWidth={1.75} />
        </button>
      </div>
      {open ? (
        <ColorDial
          label={label}
          value={value}
          anchorRef={swatchRef}
          onChange={(hex) => setColorToken(token, hex, scheme)}
          onClose={() => {
            setOpen(false);
            swatchRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}

type DialKind = "hue" | "saturation" | "lightness";

const DIALS: { kind: DialKind; label: string; max: number }[] = [
  { kind: "hue", label: "Hue", max: 360 },
  { kind: "saturation", label: "Saturation", max: 100 },
  { kind: "lightness", label: "Lightness", max: 100 },
];

function ColorDial({
  label,
  value,
  anchorRef,
  onChange,
  onClose,
}: {
  label: string;
  value: string;
  anchorRef: RefObject<HTMLButtonElement | null>;
  onChange: (hex: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const [hsl, setHsl] = useState(() => hexToHsl(value) ?? { h: 12, s: 78, l: 54 });
  const hslRef = useRef(hsl);
  hslRef.current = hsl;
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const [placed, setPlaced] = useState(false);

  const commit = (next: { h: number; s: number; l: number }) => {
    setHsl(next);
    onChange(hslToHex(next.h, next.s, next.l));
  };

  const setChannel = (kind: DialKind, raw: number) => {
    const current = hslRef.current;
    if (kind === "hue") {
      let h = raw;
      if (h > 360) h = 360;
      if (h < 0) h = ((h % 360) + 360) % 360;
      commit({ ...current, h });
      return;
    }
    const amount = Math.min(100, Math.max(0, raw));
    commit(kind === "saturation" ? { ...current, s: amount } : { ...current, l: amount });
  };

  useEffect(() => {
    const parsed = hexToHsl(value);
    if (!parsed) return;
    const current = hslRef.current;
    if (parseHex(hslToHex(current.h, current.s, current.l)) === parseHex(value)) return;
    setHsl(parsed);
  }, [value]);

  useLayoutEffect(() => {
    const pop = ref.current;
    const anchor = anchorRef.current;
    if (!pop || !anchor) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const p = pop.getBoundingClientRect();
      let top = a.top - 8 - p.height;
      let left = a.left - 8;
      if (top < 12) top = a.bottom + 8;
      if (left + p.width > window.innerWidth - 12) left = window.innerWidth - 12 - p.width;
      if (left < 12) left = 12;
      setCoords({ top, left });
      setPlaced(true);
    };
    place();
    const id = window.requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => {
      window.cancelAnimationFrame(id);
      window.removeEventListener("resize", place);
    };
  }, [anchorRef]);

  useLayoutEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>("[data-dial='hue']");
    first?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (ref.current?.contains(target as Node)) return;
      const anchor = anchorRef.current?.closest("[data-color-dial-anchor]");
      if (target instanceof Node && anchor?.contains(target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="color-dial"
      role="dialog"
      aria-label={`${label} color`}
      style={{ top: coords.top, left: coords.left, visibility: placed ? "visible" : "hidden" }}
    >
      {DIALS.map((dial) => (
        <DialTrack
          key={dial.kind}
          kind={dial.kind}
          label={dial.label}
          labelId={`${labelId}-${dial.kind}`}
          max={dial.max}
          hsl={hsl}
          onValue={(next) => setChannel(dial.kind, next)}
        />
      ))}
    </div>,
    document.body,
  );
}

function dialValue(kind: DialKind, hsl: { h: number; s: number; l: number }): number {
  if (kind === "hue") return hsl.h;
  if (kind === "saturation") return hsl.s;
  return hsl.l;
}

function dialTrack(kind: DialKind, hsl: { h: number; s: number; l: number }): string {
  if (kind === "hue") {
    const stops = [];
    for (let degrees = 0; degrees <= 360; degrees += 30) {
      stops.push(`${hslToHex(degrees, 100, 54)} ${((degrees / 360) * 100).toFixed(2)}%`);
    }
    return `linear-gradient(90deg, ${stops.join(", ")})`;
  }
  if (kind === "saturation") {
    return `linear-gradient(90deg, ${hslToHex(hsl.h, 0, hsl.l)}, ${hslToHex(hsl.h, 100, hsl.l)})`;
  }
  return `linear-gradient(90deg, ${hslToHex(hsl.h, hsl.s, 0)}, ${hslToHex(hsl.h, hsl.s, 50)}, ${hslToHex(hsl.h, hsl.s, 100)})`;
}

function DialTrack({
  kind,
  label,
  labelId,
  max,
  hsl,
  onValue,
}: {
  kind: DialKind;
  label: string;
  labelId: string;
  max: number;
  hsl: { h: number; s: number; l: number };
  onValue: (value: number) => void;
}) {
  const value = dialValue(kind, hsl);
  const fraction = Math.min(1, Math.max(0, value / max));
  const knob = hslToHex(hsl.h, hsl.s, hsl.l);

  const applyPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const knobSize = 22;
    const span = Math.max(1, rect.width - knobSize);
    const t = Math.min(1, Math.max(0, (event.clientX - rect.left - knobSize / 2) / span));
    onValue(t * max);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.key === "ArrowRight" || event.key === "ArrowUp" ? 2 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -2 : 0;
    if (event.key === "Home") {
      event.preventDefault();
      event.stopPropagation();
      onValue(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      onValue(max);
      return;
    }
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    onValue(value + step);
  };

  return (
    <div className="color-dial-row">
      <span className="color-dial-label" id={labelId}>
        {label}
      </span>
      <div
        className="color-dial-track"
        data-dial={kind}
        role="slider"
        tabIndex={0}
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.round(value)}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          applyPointer(event);
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          applyPointer(event);
        }}
        onKeyDown={onKeyDown}
      >
        <span className="color-dial-bar" style={{ background: dialTrack(kind, hsl) }} />
        <span
          className="color-dial-knob"
          style={{ background: knob, left: `calc(${fraction} * (100% - 22px))` }}
        />
      </div>
    </div>
  );
}

function AppIconPicker() {
  const api = desktopAPI();
  // Start from the choice main handed this window, so the saved icon is selected
  // on first paint instead of flashing System until IPC answers.
  const [appIcon, setAppIcon] = useState<AppIconStyle>(() => api?.initialAppIcon ?? "system");
  // The Mac's real appearance (not the in-app light/dark override), and whether the pick is kept on
  // the app while z8l is closed. Packaged builds keep it; dev builds and a failed write do not.
  const [info, setInfo] = useState({ deviceDark: false, persists: true });

  const pickedRef = useRef(false);

  useEffect(() => {
    void api?.appIcon?.().then((style) => {
      // A click that landed before this answer wins; don't snap back to the old choice.
      if (style && !pickedRef.current) setAppIcon(style);
    });
  }, [api]);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      void api?.appIconInfo?.().then((next) => {
        if (live && next) setInfo(next);
      });
    };
    refresh();
    // Fires when the Mac switches between light and dark.
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", refresh);
    return () => {
      live = false;
      media.removeEventListener("change", refresh);
    };
  }, [api]);

  const note = info.persists
    ? "System follows your Mac’s icon style. Light, Dark, and Clear show in the Dock and Finder, even when z8l is closed."
    : "System follows your Mac’s icon style, even when z8l is closed. Change it in System Settings › Appearance.";

  return (
    <AppearanceWell kicker="App icon" note={note}>
      <div className="app-icon-picker" role="radiogroup" aria-label="App icon" data-theme-group="app-icon">
        {APP_ICONS.map((option) => {
          const active = appIcon === option.id;
          const src = option.id === "clear" ? (info.deviceDark ? clearDarkIcon : clearLightIcon) : option.src;
          return (
            <button
              key={option.id}
              className={active ? "app-icon-option is-active" : "app-icon-option"}
              type="button"
              role="radio"
              aria-checked={active}
              title={
                option.id === "system"
                  ? "Match your Mac’s icon style"
                  : `Use the ${option.label.toLowerCase()} icon in the Dock`
              }
              data-theme-item=""
              onClick={() => {
                pickedRef.current = true;
                setAppIcon(option.id);
                void api?.setAppIcon?.(option.id);
              }}
            >
              <img src={src} alt="" width={64} height={64} />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
      {!info.persists && appIcon !== "system" ? (
        <p className="app-icon-closed-note">
          Light, Dark, and Clear show in the Dock while z8l is open. When it’s closed, macOS shows the System icon.
        </p>
      ) : null}
    </AppearanceWell>
  );
}

function ModeChrome({ tone, lights }: { tone: "light" | "dark"; lights: boolean }) {
  return (
    <span className={`color-mode-chrome is-${tone}`}>
      {lights ? (
        <>
          <i />
          <i />
          <i />
        </>
      ) : null}
    </span>
  );
}

function ModeBody({ tone }: { tone: "light" | "dark" }) {
  return (
    <span className={`color-mode-body is-${tone}`}>
      <span className="color-mode-nav" />
      <span className="color-mode-list">
        <i />
        <i className="is-on" />
        <i />
      </span>
      <span className="color-mode-read">
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

function ColorModeThumb({ mode }: { mode: Theme }) {
  if (mode === "system") {
    return (
      <span className="color-mode-thumb is-system" aria-hidden>
        <span className="color-mode-half">
          <ModeChrome tone="light" lights />
          <ModeBody tone="light" />
        </span>
        <span className="color-mode-half">
          <ModeChrome tone="dark" lights={false} />
          <ModeBody tone="dark" />
        </span>
      </span>
    );
  }
  const tone = mode === "dark" ? "dark" : "light";
  return (
    <span className={`color-mode-thumb is-${mode}`} aria-hidden>
      <ModeChrome tone={tone} lights />
      <ModeBody tone={tone} />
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

