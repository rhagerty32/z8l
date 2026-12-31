import { Check, Copy, Download, Library, Link2, Monitor, Moon, Paintbrush, Pencil, Plus, Share, Shuffle, Sun, Trash2, Upload, X } from "lucide-react";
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
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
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
import { InfoTip } from "./InfoTip";
import {
  COLOR_PRESETS,
  COLOR_TOKENS,
  applyImportedColors,
  formatThemeExport,
  getColorTheme,
  hexToHsl,
  hslToHex,
  parseHex,
  applyThemeCard,
  contrastFg,
  deleteCustomTheme,
  effectiveThemeCardId,
  paletteFromCore,
  parseThemeExport,
  resolveColors,
  resolvePalette,
  saveCustomTheme,
  setThemePreview,
  schemeFromMode,
  setColorToken,
  setWindowGradient,
  subscribeColorTheme,
  surpriseColors,
  type ColorScheme,
  type ColorToken,
  type SavedCustomTheme,
  type ThemePalette,
} from "../colorTheme";
import {
  formatCustomThemeJson,
  llmThemePrompt,
  parseCustomThemeJson,
  themeShareCode,
} from "../themeJson";
import {
  getShowTrafficLights,
  setShowTrafficLights,
  subscribeTrafficLights,
} from "../chrome";
import { desktopAPI, type AppIconStyle } from "../desktopApi";
import { stepPersonItem } from "../personPopoverNav";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import systemIcon from "../assets/app-icons/picker/system.png";
import lightIcon from "../assets/app-icons/picker/light.png";
import darkIcon from "../assets/app-icons/picker/dark.png";
import clearLightIcon from "../assets/app-icons/picker/clear-light.png";
import clearDarkIcon from "../assets/app-icons/picker/clear-dark.png";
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
  const prefs = useAppPrefs();
  const trafficLights = useSyncExternalStore(
    subscribeTrafficLights,
    getShowTrafficLights,
    getShowTrafficLights,
  );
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
        </div>
      </header>
      <div className="settings-body settings-theme-body">
        <AppearanceWell kicker="Color mode">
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

        <AppearanceWell>
          <ColorThemeStudio onImportingChange={setImporting} onTokenEditing={onTokenEditing} />
        </AppearanceWell>

        <LayoutWell />

        <AppearanceWell
          kicker="Window traffic lights"
          info="Show close, minimize, zoom. Off hides all three."
          extra={<PrefSwitch label="Window traffic lights" on={trafficLights} onChange={setShowTrafficLights} />}
        />

        <AppIconPicker />

        <AppearanceWell
          kicker="Composer glass"
          info="Reply-sheet solidity. 80% default; lower shows more thread through blur."
        >
          <GlassOpacitySlider value={prefs.glassOpacity} />
        </AppearanceWell>

      </div>
    </div>
  );
}

const LAYOUT_MODE_OPTIONS: { id: LayoutMode; label: string; tag?: string }[] = [
  { id: "horizontal", label: "Horizontal" },
  { id: "vertical", label: "Vertical" },
  { id: "single", label: "Single pane", tag: "New" },
];

const AUTO_SWITCH_OPTIONS: { id: LayoutTrigger; label: string; note: string }[] = [
  { id: "display", label: "Auto", note: "Follows the display this window is on." },
  { id: "width", label: "Window width", note: "Vertical when window is narrow." },
  { id: "manual", label: "Shortcut", note: "Stays until you switch it." },
];

function LayoutWell() {
  const prefs = useAppPrefs();
  const bindings = useShortcutBindings();
  const chord = formatShortcut(bindings.toggleVerticalLayout);
  const switchPaused = autoSwitchPaused(prefs.layoutMode);
  return (
    <AppearanceWell kicker="Layout">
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
              </span>
            </button>
          );
        })}
      </div>
      {prefs.layoutMode === "single" ? (
        <div className="layout-single-help">
          <div className="layout-single-help-head">
            <h4>
              How Single pane works
              <InfoTip text="Enter opens full-width; Esc/← returns to same place; J/K steps between threads." />
            </h4>
          </div>
        </div>
      ) : null}
      <div
        className={switchPaused ? "layout-auto-switch is-paused" : "layout-auto-switch"}
        aria-disabled={switchPaused}
      >
        <div className="layout-auto-switch-row">
          <div className="layout-auto-switch-copy">
            <h4 className="layout-auto-switch-kicker">
              Switch to Vertical
              <InfoTip
                text={`Paused in Single pane; only flips Horizontal ↔ Vertical.${
                  !switchPaused && prefs.layoutTrigger === "manual" && chord
                    ? ` Press ${chord} to switch; rebind in Shortcuts.`
                    : ""
                }`}
              />
            </h4>
            {switchPaused ? null : prefs.layoutTrigger === "width" ? (
              <BreakpointSlider value={prefs.layoutWidthBreakpoint} />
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
                  title={option.note}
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

const GLASS_OPACITY_DEFAULT = 80;

function GlassOpacitySlider({ value }: { value: number }) {
  const min = 40;
  const max = 100;
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="glass-opacity">
      <div className="layout-breakpoint glass-opacity-slider">
        <span className="layout-breakpoint-head">
          <span>Opacity</span>
          <span className="glass-opacity-value">
            <button
              type="button"
              className="glass-opacity-reset"
              aria-label="Reset opacity to 80 percent"
              title="Reset to 80%"
              disabled={value === GLASS_OPACITY_DEFAULT}
              onClick={() => patchAppPrefs({ glassOpacity: GLASS_OPACITY_DEFAULT })}
            >
              <Icon name="undo" size={13} />
            </button>
            <strong>{value}%</strong>
          </span>
        </span>
        <label>
          <input
            type="range"
            min={min}
            max={max}
            step={1}
            value={value}
            style={{ "--breakpoint-fill": `${fill}%` } as CSSProperties}
            aria-label="Opacity"
            aria-valuetext={`${value} percent`}
            onChange={(event) => patchAppPrefs({ glassOpacity: Number(event.target.value) })}
          />
        </label>
        <span className="layout-breakpoint-scale" aria-hidden>
          <span>40%</span>
          <span>100%</span>
        </span>
      </div>
      <div className="glass-opacity-preview" aria-hidden>
        <div className="glass-opacity-mail">
          <span className="glass-opacity-line" />
          <span className="glass-opacity-line is-mid" />
          <span className="glass-opacity-line is-short" />
          <span className="glass-opacity-line is-mid" />
        </div>
        <div className="glass-opacity-sheet" style={{ "--glass-opacity": `${value}%` } as CSSProperties}>
          <span>Reply</span>
        </div>
      </div>
    </div>
  );
}

function BreakpointSlider({ value }: { value: number }) {
  const min = VERTICAL_LAYOUT.breakpointMin;
  const max = VERTICAL_LAYOUT.breakpointMax;
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="layout-breakpoint">
      <span className="layout-breakpoint-head">
        <span>
          Vertical below
          <InfoTip text="Switch to Vertical below this width." />
        </span>
        <strong>{value.toLocaleString()} px</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={10}
        value={value}
        style={{ "--breakpoint-fill": `${fill}%` } as CSSProperties}
        aria-label="Vertical below"
        aria-valuetext={`${value} pixels`}
        onChange={(event) => patchAppPrefs({ layoutWidthBreakpoint: Number(event.target.value) })}
      />
      <span className="layout-breakpoint-scale" aria-hidden>
        <span>{min.toLocaleString()}</span>
        <span>{max.toLocaleString()}</span>
      </span>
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
  info,
  extra,
  wide,
  children,
}: {
  kicker?: string;
  note?: ReactNode;
  /** Tooltip-only explanation, shown behind an ⓘ next to the kicker. */
  info?: string;
  extra?: ReactNode;
  wide?: boolean;
  children?: ReactNode;
}) {
  const switchExtra =
    extra && typeof extra === "object" && "type" in extra && extra.type === PrefSwitch
      ? (extra.props as { on: boolean; onChange: (on: boolean) => void })
      : null;
  return (
    <section
      className={wide ? "appearance-settings-well is-wide" : "appearance-settings-well"}
      data-settings-find={kicker ? settingsFindId(kicker) : "themes"}
    >
      {kicker || extra ? (
      <div
        className={`${extra ? "appearance-settings-section-head is-split" : "appearance-settings-section-head"}${switchExtra ? " settings-switch-row" : ""}`}
        onClick={
          switchExtra
            ? (event) => {
                if ((event.target as HTMLElement).closest("button, input, select, textarea, a")) return;
                switchExtra.onChange(!switchExtra.on);
              }
            : undefined
        }
      >
        <div>
          <h3 className="appearance-settings-kicker">
            {kicker}
            {info ? <InfoTip text={info} /> : null}
          </h3>
          {note ? <p className="appearance-settings-note">{note}</p> : null}
        </div>
        {extra}
      </div>
      ) : null}
      {children}
    </section>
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

type ThemeCardModel = {
  cardId: string;
  name: string;
  purpose?: string;
  light: ThemePalette;
  dark: ThemePalette;
  custom?: SavedCustomTheme;
};

function themeOrbStyle(palette: ThemePalette): CSSProperties {
  return {
    background: [
      `radial-gradient(circle at 32% 26%, color-mix(in srgb, ${palette.selected} 78%, transparent) 0%, transparent 64%)`,
      `radial-gradient(circle at 74% 80%, color-mix(in srgb, ${palette.presence} 72%, transparent) 0%, transparent 58%)`,
      `linear-gradient(160deg, ${palette.list} 0%, ${palette.navigation} 100%)`,
    ].join(", "),
  };
}

function ThemeCardOrb({
  palette,
  mode,
  active,
  label,
  onPick,
}: {
  palette: ThemePalette;
  mode: ColorScheme;
  active: boolean;
  label: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      className={active ? "theme-card-orb is-active" : "theme-card-orb"}
      aria-label={`Use ${label} for ${mode} mode`}
      aria-pressed={active}
      title={`Use for ${mode} mode`}
      data-theme-item=""
      onClick={(event) => {
        event.stopPropagation();
        onPick();
      }}
    >
      <span className="theme-card-orb-fill" aria-hidden style={themeOrbStyle(palette)} />
      {active ? (
        <>
          <span className="theme-card-orb-ring" aria-hidden style={{ boxShadow: `inset 0 0 0 2px ${palette.presence}` }} />
          <span className="theme-card-orb-badge" aria-hidden>
            {mode === "light" ? <Sun size={10} strokeWidth={2} /> : <Moon size={10} strokeWidth={2} />}
          </span>
        </>
      ) : null}
    </button>
  );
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
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importValue, setImportValue] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ title: string; initialText: string; nonce: number } | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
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

  const flash = (message: string) => {
    setShareNote(message);
    window.setTimeout(() => setShareNote(null), 2600);
  };

  const share = async () => {
    const payload = formatThemeExport(colors);
    try {
      await navigator.clipboard.writeText(payload);
      flash("Copied");
    } catch {
      setShareNote(payload);
    }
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
  };

  const lightOwner = effectiveThemeCardId(colorTheme, "light");
  const darkOwner = effectiveThemeCardId(colorTheme, "dark");

  // Four defaults; premade catalog themes appear only once added (or while
  // one is the current selection from before the catalog split).
  const visiblePresets = COLOR_PRESETS.filter(
    (preset) =>
      !preset.catalog ||
      lightOwner === `preset:${preset.id}` ||
      darkOwner === `preset:${preset.id}`,
  );
  const cards: ThemeCardModel[] = [
    ...visiblePresets.map((preset) => ({
      cardId: `preset:${preset.id}`,
      name: preset.name,
      purpose: preset.purpose,
      light: preset.palettes?.light ?? paletteFromCore(preset.light, "light"),
      dark: preset.palettes?.dark ?? paletteFromCore(preset.dark, "dark"),
    })),
    ...colorTheme.customThemes.map((theme) => ({
      cardId: `custom:${theme.id}`,
      name: theme.name,
      purpose: theme.description || undefined,
      light: theme.light,
      dark: theme.dark,
      custom: theme,
    })),
  ];
  if (lightOwner === "custom-colors" || darkOwner === "custom-colors") {
    cards.push({
      cardId: "custom-colors",
      name: "Custom colors",
      purpose: "Your hand-picked theme colors.",
      light: paletteFromCore(colorTheme.custom.light, "light"),
      dark: paletteFromCore(colorTheme.custom.dark, "dark"),
    });
  }

  const uniqueThemeId = (base: string) => {
    const trimmed = base.slice(0, 64);
    let id = trimmed;
    let n = 2;
    while (
      colorTheme.customThemes.some((theme) => theme.id === id) ||
      COLOR_PRESETS.some((preset) => preset.id === id)
    ) {
      id = `${trimmed.slice(0, 60)}-${n++}`;
    }
    return id;
  };

  const openEditor = (title: string, initialText: string) =>
    setEditor({ title, initialText, nonce: Date.now() });

  const createTheme = () => {
    // Seed from what is on screen now: each mode's effective palette.
    const light = resolvePalette(colorTheme, "light") ?? paletteFromCore(resolveColors(colorTheme, "light"), "light");
    const dark = resolvePalette(colorTheme, "dark") ?? paletteFromCore(resolveColors(colorTheme, "dark"), "dark");
    openEditor(
      "Create theme",
      formatCustomThemeJson({
        id: uniqueThemeId("custom-theme"),
        name: "Custom theme",
        description: "",
        author: "",
        light,
        dark,
      }),
    );
  };

  const duplicateCard = (card: ThemeCardModel) => {
    openEditor(
      "Duplicate theme",
      formatCustomThemeJson({
        id: uniqueThemeId(`${card.custom?.id ?? card.cardId.replace(/^preset:/, "")}-copy`),
        name: `${card.name.slice(0, 75)} copy`,
        description: card.custom?.description ?? "",
        author: card.custom?.author ?? "",
        light: card.light,
        dark: card.dark,
      }),
    );
  };

  const shareCard = async (card: ThemeCardModel) => {
    if (!card.custom) return;
    try {
      await navigator.clipboard.writeText(themeShareCode(card.custom));
      flash(`Share link for “${card.name}” copied`);
    } catch {
      flash("Copy failed — open Edit and copy the JSON instead.");
    }
  };

  return (
    <div className="color-theme-studio">
      <div className="theme-grid-head">
        <h4 className="theme-grid-title">Themes</h4>
        <div className="theme-grid-actions">
          <button type="button" className="theme-grid-btn" onClick={createTheme}>
            <Paintbrush size={13} strokeWidth={1.75} aria-hidden /> Create theme
          </button>
          <button
            type="button"
            className="theme-grid-btn"
            onClick={() => openEditor("Add theme", "")}
          >
            <Plus size={13} strokeWidth={1.75} aria-hidden /> Add theme
          </button>
          <button type="button" className="theme-grid-btn" onClick={() => setCatalogOpen(true)}>
            <Library size={13} strokeWidth={1.75} aria-hidden /> Catalog
          </button>
        </div>
      </div>
      {shareNote ? <p className="theme-color-note">{shareNote}</p> : null}
      <div className="theme-card-grid" data-theme-group="themes">
        {cards.map((card) => {
          const lightActive = lightOwner === card.cardId;
          const darkActive = darkOwner === card.cardId;
          const confirming = card.custom && confirmDeleteId === card.custom.id;
          return (
            <div
              key={card.cardId}
              className={lightActive || darkActive ? "theme-card is-active" : "theme-card"}
              title={card.purpose}
              onClick={() => applyThemeCard(card.cardId)}
            >
              <div className="theme-card-orbs">
                <ThemeCardOrb
                  palette={card.light}
                  mode="light"
                  active={lightActive}
                  label={card.name}
                  onPick={() => applyThemeCard(card.cardId, "light")}
                />
                <ThemeCardOrb
                  palette={card.dark}
                  mode="dark"
                  active={darkActive}
                  label={card.name}
                  onPick={() => applyThemeCard(card.cardId, "dark")}
                />
              </div>
              <div className="theme-card-foot">
                <button
                  type="button"
                  className="theme-card-name"
                  aria-pressed={lightActive && darkActive}
                  title={`Use ${card.name} for both light and dark`}
                  data-theme-item=""
                  onClick={(event) => {
                    event.stopPropagation();
                    applyThemeCard(card.cardId);
                  }}
                >
                  {card.name}
                </button>
                <span className="theme-card-actions" onClick={(event) => event.stopPropagation()}>
                  {confirming ? (
                    <>
                      <button
                        type="button"
                        className="theme-card-action is-danger-text"
                        onClick={() => {
                          deleteCustomTheme(card.custom!.id);
                          setConfirmDeleteId(null);
                          flash(`Deleted “${card.name}”`);
                        }}
                      >
                        Delete?
                      </button>
                      <button type="button" className="theme-card-action" onClick={() => setConfirmDeleteId(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="theme-card-action"
                        aria-label={`Duplicate ${card.name}`}
                        title="Duplicate theme"
                        onClick={() => duplicateCard(card)}
                      >
                        <Copy size={14} strokeWidth={1.75} aria-hidden />
                      </button>
                      {card.custom ? (
                        <>
                          <button
                            type="button"
                            className="theme-card-action"
                            aria-label={`Edit ${card.name}`}
                            title="Edit theme"
                            onClick={() => openEditor("Edit theme", formatCustomThemeJson(card.custom!))}
                          >
                            <Pencil size={14} strokeWidth={1.75} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="theme-card-action"
                            aria-label={`Share ${card.name}`}
                            title="Share theme"
                            onClick={() => void shareCard(card)}
                          >
                            <Upload size={14} strokeWidth={1.75} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="theme-card-action is-danger"
                            aria-label={`Delete ${card.name}`}
                            title="Delete theme"
                            onClick={() => setConfirmDeleteId(card.custom!.id)}
                          >
                            <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                          </button>
                        </>
                      ) : null}
                    </>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="appearance-settings-section-head">
        <h4 className="appearance-settings-kicker is-sub">
          Theme colors
          <InfoTip text="Edit light colors in Light mode, dark colors in Dark mode." />
        </h4>
      </div>
      <div className="theme-color-actions">
        <button className="ghost-chip" type="button" onClick={() => void share()}>
          <Share size={13} strokeWidth={1.75} aria-hidden />
          Share
        </button>
        <InfoTip text="Copy theme colors to clipboard." />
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
        <InfoTip text="Paste four hex colors." />
        <button className="ghost-chip" type="button" onClick={() => surpriseColors()}>
          <Shuffle size={13} strokeWidth={1.75} aria-hidden />
          Surprise me
        </button>
        <InfoTip text="Random colors." />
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
          <InfoTip text="Four comma-separated hex colors." />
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
      <div
        className="pref-section-head theme-gradient-head settings-switch-row"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("button, input, select, textarea, a")) return;
          setWindowGradient(!colorTheme.windowGradient);
        }}
      >
        <div className="appearance-settings-section-head">
          <strong className="appearance-gradient-label">
            Window gradient
            <i className="theme-gradient-swatch" aria-hidden />
            <InfoTip text="Blend navigation and selected-item colors in window chrome." />
          </strong>
        </div>
        <PrefSwitch
          label="Window gradient"
          on={colorTheme.windowGradient}
          onChange={setWindowGradient}
        />
      </div>
      {catalogOpen ? (
        <ThemeCatalogModal
          colorTheme={colorTheme}
          onClose={() => setCatalogOpen(false)}
          onAdded={(name) => flash(`“${name}” added and applied`)}
        />
      ) : null}
      {editor ? (
        <CustomThemeEditorModal
          key={editor.nonce}
          title={editor.title}
          initialText={editor.initialText}
          scheme={scheme}
          onClose={() => setEditor(null)}
          onSaved={(name) => {
            setEditor(null);
            flash(`Saved “${name}”`);
          }}
        />
      ) : null}
    </div>
  );
}

/** Mini z8l window so a theme reads as the real app: sidebar, thread
 *  list, reading pane, composer, badges — all from the palette. */
function ThemeMiniPreview({ palette }: { palette: ThemePalette }) {
  const navInk = contrastFg(palette.navigation);
  const selectedInk = contrastFg(palette.selected);
  const rows = [
    { initials: "LM", sender: "Lorenzo Vitale", subject: "Signed portal fee schedule", preview: "Ashley Moore and Lorenzo Vitale", time: "9:41 AM", unread: true, selected: true, cc: false },
    { initials: "V", sender: "Vercel", subject: "Deployment ready: z8l-web", preview: "Preview deployment is live", time: "Dec 24", unread: false, selected: false, cc: true },
    { initials: "JP", sender: "June Park", subject: "Re: Thursday sync", preview: "Sounds good — see you then", time: "Mon", unread: true, selected: false, cc: false },
  ];
  return (
    <div
      className="theme-mini"
      aria-hidden
      style={{ background: palette.canvas, color: palette.text, borderColor: palette.border }}
    >
      <div className="theme-mini-sidebar" style={{ background: palette.navigation, color: navInk }}>
        <div className="theme-mini-brand">
          <span className="theme-mini-logo" style={{ background: palette.presence, color: contrastFg(palette.presence) }}>z</span>
          <strong>z8l</strong>
        </div>
        <div className="theme-mini-nav is-selected" style={{ background: palette.selected, color: selectedInk }}>
          <span>Inbox</span>
          <span className="theme-mini-count" style={{ background: palette.notifications, color: contrastFg(palette.notifications) }}>2</span>
        </div>
        <div className="theme-mini-nav"><span>To do</span><span className="theme-mini-nav-count">5</span></div>
        <div className="theme-mini-nav"><span>Sent</span></div>
        <div className="theme-mini-nav"><span>Scheduled</span></div>
        <div className="theme-mini-labels">
          <span><i style={{ background: palette.presence }} />Work</span>
          <span><i style={{ background: palette.notifications }} />Receipts</span>
        </div>
      </div>
      <div className="theme-mini-list" style={{ background: palette.list, borderColor: palette.border }}>
        <div className="theme-mini-list-head">
          <strong>Inbox</strong>
          <span className="theme-mini-search" style={{ background: palette.hover, color: palette.textFaint, borderColor: palette.border }}>Search</span>
        </div>
        {rows.map((row) => (
          <div
            key={row.subject}
            className={row.selected ? "theme-mini-row is-selected" : "theme-mini-row"}
            style={row.selected ? { background: palette.selected, color: selectedInk } : undefined}
          >
            <span
              className="theme-mini-avatar"
              style={{ background: row.selected ? selectedInk : palette.hover, color: row.selected ? palette.selected : palette.textMuted }}
            >
              {row.initials}
            </span>
            <span className="theme-mini-row-copy">
              <span className="theme-mini-row-top">
                <strong>{row.sender}</strong>
                {row.cc ? (
                  <span className="theme-mini-cc" style={{ borderColor: palette.border, color: palette.textMuted }}>Cc</span>
                ) : null}
                <em style={{ color: row.selected ? selectedInk : palette.textFaint }}>{row.time}</em>
              </span>
              <span className="theme-mini-subject">{row.subject}</span>
              <span className="theme-mini-preview" style={{ color: row.selected ? selectedInk : palette.textMuted }}>
                {row.preview}
              </span>
            </span>
            {row.unread ? <i className="theme-mini-unread" style={{ background: palette.presence }} /> : null}
          </div>
        ))}
      </div>
      <div className="theme-mini-thread" style={{ background: palette.thread, borderColor: palette.border }}>
        <div className="theme-mini-thread-head">
          <strong>Signed portal fee schedule</strong>
          <span className="theme-mini-todo" style={{ background: palette.elevated, borderColor: palette.border, color: palette.text }}>
            <i style={{ borderColor: palette.presence }} /> To do
          </span>
        </div>
        <div className="theme-mini-sender">
          <span className="theme-mini-avatar" style={{ background: palette.hover, color: palette.textMuted }}>LM</span>
          <span>
            <strong>Lorenzo Vitale</strong>
            <em style={{ color: palette.textFaint }}>to Ryan · 9:41 AM</em>
          </span>
        </div>
        <p style={{ color: palette.textMuted }}>
          The updated fee schedule is attached. Rates hold through the end of the quarter, and the
          portal copy matches what we signed.
        </p>
        <div className="theme-mini-composer" style={{ background: palette.elevated, borderColor: palette.border }}>
          <span style={{ color: palette.textFaint }}>Reply to Lorenzo…</span>
          <span className="theme-mini-send" style={{ background: palette.selected, color: selectedInk }}>Send</span>
        </div>
      </div>
    </div>
  );
}

function CustomThemeEditorModal({
  title,
  initialText,
  scheme,
  onClose,
  onSaved,
}: {
  title: string;
  initialText: string;
  scheme: ColorScheme;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const colorTheme = useSyncExternalStore(subscribeColorTheme, getColorTheme, getColorTheme);
  const [text, setText] = useState(initialText);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const parsed = text.trim() ? parseCustomThemeJson(text) : { theme: null, errors: [], warnings: [] };
  const previewPalette = parsed.theme?.[scheme] ?? resolvePalette(colorTheme, scheme);

  // Live preview: valid JSON recolors the whole app behind the modal as
  // you type; closing it restores the saved theme.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!text.trim()) {
        setErrors([]);
        setWarnings([]);
        setThemePreview(null);
        return;
      }
      const next = parseCustomThemeJson(text);
      setErrors(next.errors);
      setWarnings(next.warnings);
      setThemePreview(next.theme ? { light: next.theme.light, dark: next.theme.dark } : null);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  useEffect(() => () => setThemePreview(null), []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    textareaRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const modal = textareaRef.current?.closest(".theme-editor-modal");
        if (!modal) return;
        const focusables = [...modal.querySelectorAll<HTMLElement>(
          "button:not(:disabled), textarea, input:not([hidden])",
        )].filter((el) => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      opener?.focus({ preventScroll: true });
    };
  }, []);

  const flash = (message: string) => {
    setNote(message);
    window.setTimeout(() => setNote(null), 2600);
  };
  const copyText = async (value: string, message: string) => {
    try {
      await navigator.clipboard.writeText(value);
      flash(message);
    } catch {
      flash("Copy failed — select the JSON and copy it manually.");
    }
  };
  const save = () => {
    const next = parseCustomThemeJson(text);
    setErrors(next.errors);
    setWarnings(next.warnings);
    if (!next.theme) return;
    // Add mode never silently overwrites an existing theme with the
    // same id; it lands as a numbered copy instead.
    if (title === "Add theme" && next.theme.id) {
      const existing = new Set(getColorTheme().customThemes.map((theme) => theme.id));
      if (existing.has(next.theme.id)) {
        let n = 2;
        let id = `${next.theme.id.slice(0, 60)}-${n}`;
        while (existing.has(id)) id = `${next.theme.id.slice(0, 60)}-${++n}`;
        next.theme = { ...next.theme, id };
      }
    }
    const saved = saveCustomTheme(next.theme);
    onSaved(saved.name);
  };
  const exportJson = () => {
    const next = parseCustomThemeJson(text);
    if (!next.theme) {
      setErrors(next.errors);
      return;
    }
    const blob = new Blob([formatCustomThemeJson(next.theme)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${next.theme.id ?? "z8l-theme"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    flash("Theme JSON downloaded");
  };

  return createPortal(
    <div
      className="theme-editor-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="theme-editor-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="theme-editor-head">
          <div>
            <h3>{title}</h3>
            <p>Edit the JSON, preview it live, save it to your themes.</p>
          </div>
          <button type="button" className="theme-editor-close" aria-label="Close theme editor" onClick={onClose}>
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <div className="theme-editor-body">
          <div className="theme-json-editor">
            {previewPalette ? <ThemeMiniPreview palette={previewPalette} /> : null}
            <textarea
              ref={textareaRef}
              className="theme-json-input"
              value={text}
              spellCheck={false}
              aria-label="Custom theme JSON"
              aria-invalid={errors.length > 0}
              rows={16}
              placeholder="Paste theme JSON from an LLM, a T3 Code theme file, or a z8l share link…"
              onChange={(event) => setText(event.target.value)}
            />
            {errors.length ? (
              <ul className="theme-json-messages is-error">
                {errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            ) : null}
            {warnings.length ? (
              <ul className="theme-json-messages is-warning">
                {warnings.slice(0, 6).map((warning) => <li key={warning}>{warning}</li>)}
                {warnings.length > 6 ? <li>…and {warnings.length - 6} more contrast warnings.</li> : null}
              </ul>
            ) : null}
            <div className="theme-color-actions theme-json-actions">
              <button className="settings-save theme-json-save" type="button" disabled={!parsed.theme} onClick={save}>
                Save theme
              </button>
              <button
                className="ghost-chip"
                type="button"
                onClick={() => void copyText(llmThemePrompt(parsed.theme ?? undefined), "LLM prompt copied")}
              >
                <Copy size={13} strokeWidth={1.75} aria-hidden /> Copy LLM prompt
              </button>
              <button className="ghost-chip" type="button" onClick={() => fileRef.current?.click()}>
                <Upload size={13} strokeWidth={1.75} aria-hidden /> Import file
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json,text/plain"
                hidden
                aria-label="Import theme JSON file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  void file.text().then((contents) => {
                    setText(contents);
                    flash(`Imported ${file.name} — review, then Save`);
                  });
                }}
              />
              <button className="ghost-chip" type="button" onClick={exportJson}>
                <Download size={13} strokeWidth={1.75} aria-hidden /> Export JSON
              </button>
              <button
                className="ghost-chip"
                type="button"
                onClick={() => {
                  if (parsed.theme) void copyText(themeShareCode(parsed.theme), "Share link copied");
                  else setErrors(parsed.errors);
                }}
              >
                <Link2 size={13} strokeWidth={1.75} aria-hidden /> Copy share link
              </button>
              {note ? <span className="theme-color-note">{note}</span> : null}
            </div>
            <p className="appearance-settings-note">
              Paste JSON from an LLM, a T3 Code theme file, or a z8l share link. Valid edits preview live; nothing is saved until you press Save theme.
            </p>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}


/** Soft mesh used by the T3 Code theme orbs: a paper base plus two color blooms. */



function ThemeCatalogModal({
  colorTheme,
  onClose,
  onAdded,
}: {
  colorTheme: ReturnType<typeof getColorTheme>;
  onClose: () => void;
  onAdded: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const previewTimer = useRef<number | null>(null);
  const clearTimer = useRef<number | null>(null);
  const clearPreview = useCallback(() => {
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    if (clearTimer.current) window.clearTimeout(clearTimer.current);
    previewTimer.current = null;
    clearTimer.current = null;
    setThemePreview(null);
  }, []);
  // Hover/focus previews the theme live across the app; leaving reverts to
  // the selected theme. Debounced both ways so sweeping the grid does not
  // flicker the whole window through every card.
  const preview = useCallback(
    (preset: (typeof COLOR_PRESETS)[number]) => {
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
      clearTimer.current = null;
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
      previewTimer.current = window.setTimeout(() => {
        setThemePreview({
          light: preset.palettes?.light ?? paletteFromCore(preset.light, "light"),
          dark: preset.palettes?.dark ?? paletteFromCore(preset.dark, "dark"),
        });
      }, 90);
    },
    [],
  );
  const scheduleClear = useCallback(() => {
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    previewTimer.current = null;
    if (clearTimer.current) window.clearTimeout(clearTimer.current);
    clearTimer.current = window.setTimeout(() => setThemePreview(null), 140);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      clearPreview();
    };
  }, [onClose, clearPreview]);

  const catalog = COLOR_PRESETS.filter(
    (preset) =>
      preset.catalog &&
      (preset.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        preset.purpose.toLowerCase().includes(query.trim().toLowerCase())),
  );

  const add = (preset: (typeof COLOR_PRESETS)[number]) => {
    // Click/Add commits the preview: the theme joins the grid as the
    // user's editable copy and applies to both modes.
    clearPreview();
    if (colorTheme.customThemes.some((theme) => theme.id === preset.id)) {
      applyThemeCard(`custom:${preset.id}`);
    } else {
      saveCustomTheme({
        id: preset.id,
        name: preset.name,
        description: preset.purpose,
        author: "",
        light: preset.palettes?.light ?? paletteFromCore(preset.light, "light"),
        dark: preset.palettes?.dark ?? paletteFromCore(preset.dark, "dark"),
      });
    }
    onAdded(preset.name);
  };

  return createPortal(
    <div
      className="theme-editor-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="theme-editor-modal is-catalog" role="dialog" aria-modal="true" aria-label="Theme catalog">
        <div className="theme-editor-head">
          <div>
            <h3>Theme catalog</h3>
            <p>Hover to preview live. Click a theme to add and apply it.</p>
          </div>
          <button type="button" className="theme-editor-close" aria-label="Close theme catalog" onClick={onClose}>
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <div className="theme-editor-body">
          <input
            className="settings-text-input theme-catalog-search"
            value={query}
            placeholder="Search themes"
            aria-label="Search theme catalog"
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="theme-card-grid theme-catalog-grid">
            {catalog.map((preset) => {
              const added = colorTheme.customThemes.some((theme) => theme.id === preset.id);
              const light = preset.palettes?.light ?? paletteFromCore(preset.light, "light");
              const dark = preset.palettes?.dark ?? paletteFromCore(preset.dark, "dark");
              return (
                <div
                  key={preset.id}
                  className="theme-card"
                  title={preset.purpose}
                  onMouseEnter={() => preview(preset)}
                  onMouseLeave={scheduleClear}
                  onClick={() => add(preset)}
                >
                  <div className="theme-card-orbs">
                    <span className="theme-card-orb is-static" aria-hidden>
                      <span className="theme-card-orb-fill" style={themeOrbStyle(light)} />
                    </span>
                    <span className="theme-card-orb is-static" aria-hidden>
                      <span className="theme-card-orb-fill" style={themeOrbStyle(dark)} />
                    </span>
                  </div>
                  <div className="theme-card-foot">
                    <span className="theme-card-name">{preset.name}</span>
                    <button
                      type="button"
                      className="theme-grid-btn"
                      onFocus={() => preview(preset)}
                      onBlur={scheduleClear}
                      onClick={(event) => {
                        event.stopPropagation();
                        add(preset);
                      }}
                    >
                      {added ? (
                        <>
                          <Check size={13} strokeWidth={2} aria-hidden /> Added
                        </>
                      ) : (
                        <>
                          <Plus size={13} strokeWidth={1.75} aria-hidden /> Add
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {catalog.length === 0 ? <p className="appearance-settings-note">No catalog themes match.</p> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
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
        {detail ? <InfoTip text={detail} /> : null}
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
    ? "System follows your Mac. Others show in Dock/Finder, even when closed."
    : `System follows your Mac, even when closed. Change it in System Settings › Appearance.${
        appIcon !== "system" ? " While open only; closed, macOS shows System." : ""
      }`;

  return (
    <AppearanceWell kicker="App icon" info={note}>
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
              data-theme-item=""
              onClick={() => {
                pickedRef.current = true;
                setAppIcon(option.id);
                try {
                  localStorage.setItem("z8l.appIcon", option.id);
                } catch {
                  /* storage blocked */
                }
                void api?.setAppIcon?.(option.id);
              }}
            >
              <img src={src} alt="" width={64} height={64} />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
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

