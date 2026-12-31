import { Check, Copy, Download, Library, Monitor, Moon, Paintbrush, Pencil, Plus, Sun, Trash2, Upload, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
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
import { ThemeHexPicker, type HexPickerAnchor } from "./ThemeHexPicker";
import { findHexTokens, hexTokenAt, normalizeHex, type HexToken } from "../themeHex";
import {
  COLOR_PRESETS,
  getColorTheme,
  applyThemeCard,
  contrastFg,
  deleteCustomTheme,
  effectiveThemeCardId,
  paletteFromCore,
  resolveColors,
  resolvePalette,
  saveCustomTheme,
  setPreviewScheme,
  setThemePreview,
  schemeFromMode,
  setWindowGradient,
  setWindowGradientSettings,
  subscribeColorTheme,
  type ColorScheme,
  type SavedCustomTheme,
  type ThemePalette,
} from "../colorTheme";
import {
  formatCustomThemeJson,
  llmThemePrompt,
  parseCustomThemeJson,
  themeDownloadFilename,
} from "../themeJson";
import { pushActionToast } from "../actionToast";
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
      className="settings-theme"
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
          <ColorThemeStudio />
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

function ColorThemeStudio() {
  const colorTheme = useSyncExternalStore(subscribeColorTheme, getColorTheme, getColorTheme);
  const scheme = useResolvedScheme();
  const [editor, setEditor] = useState<{ title: string; initialText: string; nonce: number } | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Export success morphs the button itself into a green check for a
  // couple of seconds — the toast is too far from the click to notice.
  const [exportedCardId, setExportedCardId] = useState<string | null>(null);
  const exportedTimer = useRef<number | null>(null);
  const markExported = (id: string) => {
    if (exportedTimer.current) window.clearTimeout(exportedTimer.current);
    setExportedCardId(id);
    exportedTimer.current = window.setTimeout(() => setExportedCardId(null), 2000);
  };
  useEffect(() => () => {
    if (exportedTimer.current) window.clearTimeout(exportedTimer.current);
  }, []);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const cardRects = useRef(new Map<string, DOMRect>());

  // Toast overlay, never inline text — feedback must not shift the grid.
  const flash = (message: string) => pushActionToast({ verb: message, undoable: false, ttlMs: 3_000 });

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

  // FLIP: when a card leaves the grid, remaining cards slide from their
  // old positions to the new layout instead of snapping.
  const cardIds = cards.map((card) => card.cardId).join("|");
  useLayoutEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, DOMRect>();
    for (const [id, el] of cardRefs.current) {
      if (!el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      next.set(id, rect);
      const prev = cardRects.current.get(id);
      if (!reduced && prev && (prev.left !== rect.left || prev.top !== rect.top)) {
        el.animate(
          [
            { transform: `translate(${prev.left - rect.left}px, ${prev.top - rect.top}px)` },
            { transform: "translate(0, 0)" },
          ],
          { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
    }
    cardRects.current = next;
  }, [cardIds]);

  const deleteCard = (card: ThemeCardModel) => {
    if (!card.custom) return;
    const id = card.custom.id;
    const finish = () => {
      deleteCustomTheme(id);
      setConfirmDeleteId(null);
      setDeletingId(null);
      flash(`Deleted “${card.name}”`);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    // Animate the card away first; removal then FLIPs the grid closed.
    setDeletingId(id);
    window.setTimeout(finish, 260);
  };

  const shareCard = async (card: ThemeCardModel) => {
    if (!card.custom) return;
    const filename = themeDownloadFilename(card.name);
    const contents = `${formatCustomThemeJson(card.custom)}\n`;
    try {
      const api = desktopAPI();
      if (api?.saveDownloadFile) {
        const result = await api.saveDownloadFile(filename, contents);
        if (!result.ok) throw new Error(result.error ?? "save failed");
        markExported(card.custom.id);
        return;
      }
      const blob = new Blob([contents], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      markExported(card.custom.id);
    } catch {
      flash("Could not save the theme file — open Edit and export the JSON instead.");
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
          <button type="button" className="theme-grid-btn" onClick={() => setCatalogOpen(true)}>
            <Library size={13} strokeWidth={1.75} aria-hidden /> Catalog
          </button>
        </div>
      </div>
      <div className="theme-card-grid" data-theme-group="themes">
        {cards.map((card) => {
          const lightActive = lightOwner === card.cardId;
          const darkActive = darkOwner === card.cardId;
          const confirming = card.custom && confirmDeleteId === card.custom.id;
          return (
            <div
              key={card.cardId}
              ref={(el) => {
                if (el) cardRefs.current.set(card.cardId, el);
                else cardRefs.current.delete(card.cardId);
              }}
              className={
                "theme-card" +
                (lightActive || darkActive ? " is-active" : "") +
                (deletingId === card.custom?.id ? " is-deleting" : "")
              }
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
                    <span key="confirm" className="theme-card-actions-swap">
                      <button
                        type="button"
                        className="theme-card-confirm-btn"
                        autoFocus
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        className="theme-card-confirm-btn is-delete"
                        onClick={() => deleteCard(card)}
                      >
                        Delete
                      </button>
                    </span>
                  ) : (
                    <span key="icons" className="theme-card-actions-swap">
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
                            className={
                              "theme-card-action export-morph" +
                              (exportedCardId === card.custom.id ? " is-export-success" : "")
                            }
                            aria-label={
                              exportedCardId === card.custom.id
                                ? `Exported ${card.name} to Downloads`
                                : `Share ${card.name}`
                            }
                            title={
                              exportedCardId === card.custom.id
                                ? "Saved to Downloads"
                                : "Download theme JSON to share"
                            }
                            onClick={() => void shareCard(card)}
                          >
                            {exportedCardId === card.custom.id ? (
                              <Check key="check" className="export-morph-check" size={14} strokeWidth={2.5} aria-hidden />
                            ) : (
                              <Upload key="share" size={14} strokeWidth={1.75} aria-hidden />
                            )}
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
                    </span>
                  )}
                </span>
              </div>
            </div>
          );
        })}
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
      <div
        className={
          colorTheme.windowGradient
            ? "theme-gradient-sliders is-open"
            : "theme-gradient-sliders"
        }
        aria-hidden={!colorTheme.windowGradient}
      >
        <div className="theme-gradient-sliders-inner">
          <div className="layout-breakpoint theme-gradient-slider">
            <span className="layout-breakpoint-head">
              <span>Intensity</span>
              <span className="glass-opacity-value">
                <button
                  type="button"
                  className="glass-opacity-reset"
                  aria-label="Reset intensity to 62 percent"
                  title="Reset to 62%"
                  disabled={colorTheme.windowGradientIntensity === 62}
                  tabIndex={colorTheme.windowGradient ? 0 : -1}
                  onClick={() => setWindowGradientSettings(62, colorTheme.windowGradientAngle)}
                >
                  <Icon name="undo" size={13} />
                </button>
                <strong>{colorTheme.windowGradientIntensity}%</strong>
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={colorTheme.windowGradientIntensity}
              tabIndex={colorTheme.windowGradient ? 0 : -1}
              style={{ "--breakpoint-fill": `${colorTheme.windowGradientIntensity}%` } as CSSProperties}
              aria-label="Window gradient intensity"
              aria-valuetext={`${colorTheme.windowGradientIntensity} percent`}
              onChange={(event) =>
                setWindowGradientSettings(Number(event.target.value), colorTheme.windowGradientAngle)
              }
            />
            <span className="layout-breakpoint-scale" aria-hidden>
              <span>Subtle</span>
              <span>Bold</span>
            </span>
          </div>
          <div className="layout-breakpoint theme-gradient-slider">
            <span className="layout-breakpoint-head">
              <span>Angle</span>
              <span className="glass-opacity-value">
                <button
                  type="button"
                  className="glass-opacity-reset"
                  aria-label="Reset angle to 165 degrees"
                  title="Reset to 165°"
                  disabled={colorTheme.windowGradientAngle === 165}
                  tabIndex={colorTheme.windowGradient ? 0 : -1}
                  onClick={() => setWindowGradientSettings(colorTheme.windowGradientIntensity, 165)}
                >
                  <Icon name="undo" size={13} />
                </button>
                <strong>{colorTheme.windowGradientAngle}°</strong>
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={360}
              step={1}
              value={colorTheme.windowGradientAngle}
              tabIndex={colorTheme.windowGradient ? 0 : -1}
              style={
                { "--breakpoint-fill": `${(colorTheme.windowGradientAngle / 360) * 100}%` } as CSSProperties
              }
              aria-label="Window gradient angle"
              aria-valuetext={`${colorTheme.windowGradientAngle} degrees`}
              onChange={(event) =>
                setWindowGradientSettings(colorTheme.windowGradientIntensity, Number(event.target.value))
              }
            />
            <span className="layout-breakpoint-scale" aria-hidden>
              <span>0°</span>
              <span>360°</span>
            </span>
          </div>
        </div>
      </div>
      {catalogOpen ? (
        <ThemeCatalogModal
          scheme={scheme}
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
              style={{
                background: row.selected ? selectedInk : palette.hover,
                color: contrastFg(row.selected ? selectedInk : palette.hover),
                borderColor: palette.border,
              }}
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
          <span
            className="theme-mini-avatar"
            style={{ background: palette.hover, color: contrastFg(palette.hover), borderColor: palette.border }}
          >
            LM
          </span>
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
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const parsed = text.trim() ? parseCustomThemeJson(text) : { theme: null, errors: [], warnings: [] };
  // Last valid theme holds the preview while a hex is half-typed, so the
  // app behind the modal never flickers back to the saved theme.
  const [lastValid, setLastValid] = useState(() => parseCustomThemeJson(initialText).theme);
  const lastValidRef = useRef(lastValid);
  lastValidRef.current = lastValid;
  const previewPalette =
    parsed.theme?.[scheme] ?? lastValid?.[scheme] ?? resolvePalette(colorTheme, scheme);

  const flash = (message: string) => pushActionToast({ verb: message, undoable: false, ttlMs: 3_000 });

  // --- Hex picker (option A) -------------------------------------------------
  const tokens = useMemo(() => findHexTokens(text), [text]);
  const invalidTokens = tokens.filter((token) => !token.valid);
  const [caret, setCaret] = useState(0);
  const [exported, setExported] = useState(false);
  const exportedTimer = useRef<number | null>(null);
  const markExported = () => {
    if (exportedTimer.current) window.clearTimeout(exportedTimer.current);
    setExported(true);
    exportedTimer.current = window.setTimeout(() => setExported(false), 2000);
  };
  useEffect(() => () => {
    if (exportedTimer.current) window.clearTimeout(exportedTimer.current);
  }, []);
  const [editorFocused, setEditorFocused] = useState(false);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [metrics, setMetrics] = useState({ charWidth: 7.23, lineHeight: 18 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [picker, setPicker] = useState<{
    token: HexToken;
    original: string;
    originalValue: string;
    current: string;
    anchor: HexPickerAnchor;
  } | null>(null);
  const pickerRef = useRef(picker);
  pickerRef.current = picker;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const measure = () => {
      const style = getComputedStyle(textarea);
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.font = style.font;
        const charWidth = ctx.measureText("MMMMMMMMMM").width / 10;
        const lineHeight = Number.parseFloat(style.lineHeight) || 18;
        setMetrics({ charWidth, lineHeight });
      }
      setViewport({ width: textarea.clientWidth, height: textarea.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);

  const backdropText = useMemo(() => {
    if (!tokens.length) return text;
    const chars = text.split("");
    for (const token of tokens) {
      if (chars[token.start - 1] === '"') chars[token.start - 1] = " ";
      if (chars[token.end] === '"') chars[token.end] = " ";
    }
    return chars.join("");
  }, [text, tokens]);
  const caretLine = text.slice(0, caret).split("\n").length - 1;
  const activeToken = picker
    ? tokens.find((token) => token.start === picker.token.start) ?? picker.token
    : tokens.find((token) => token.line === caretLine) ?? null;
  const tokenX = (token: HexToken) =>
    1 + 14 + token.column * metrics.charWidth - scroll.left;
  const lineY = (line: number) => 1 + 12 + line * metrics.lineHeight - scroll.top;
  // Chips, swatches, and underlines only render fully inside the textarea
  // viewport, so nothing spills past the container border while scrolling
  // or when the editor is resized shorter than the JSON.
  const visibleTokens = tokens.filter((token) => {
    if (!viewport.height || !viewport.width) return true;
    const top = lineY(token.line);
    const left = tokenX(token) - 19;
    const width = token.value.length * metrics.charWidth + 25;
    return (
      top >= 1 &&
      top + metrics.lineHeight <= viewport.height - 1 &&
      left >= 1 &&
      left + width <= viewport.width - 1
    );
  });
  const visibleInvalidTokens = visibleTokens.filter((token) => !token.valid);
  const highlightLine = activeToken?.line ?? caretLine;
  const highlightVisible =
    !viewport.height ||
    (lineY(highlightLine) >= 1 &&
      lineY(highlightLine) + metrics.lineHeight <= viewport.height - 1);

  const previewText = (nextText: string) => {
    const next = parseCustomThemeJson(nextText);
    if (next.theme) {
      setLastValid(next.theme);
      setThemePreview({ light: next.theme.light, dark: next.theme.dark });
    }
    return next;
  };

  const openPicker = (token: HexToken) => {
    const normalized = normalizeHex(token.value);
    const textarea = textareaRef.current;
    if (!normalized || !textarea) return;
    const rect = textarea.getBoundingClientRect();
    const x = rect.left + tokenX(token);
    const y = rect.top + lineY(token.line);
    setCaret(token.start);
    setPicker({
      token,
      original: normalized,
      originalValue: token.value,
      current: normalized,
      anchor: { left: x, right: x + token.value.length * metrics.charWidth, top: y, bottom: y + metrics.lineHeight },
    });
  };

  const applyPickerColor = (hex: string) => {
    const open = pickerRef.current;
    if (!open) return;
    const current = textRef.current;
    const nextText = current.slice(0, open.token.start) + hex + current.slice(open.token.end);
    textRef.current = nextText;
    setText(nextText);
    setPicker({
      ...open,
      current: hex,
      token: { ...open.token, value: hex, end: open.token.start + hex.length },
    });
    previewText(nextText);
  };

  const closePicker = (restore: boolean) => {
    const open = pickerRef.current;
    if (!open) return;
    let selection = open.token.end;
    if (restore) {
      const current = textRef.current;
      const nextText =
        current.slice(0, open.token.start) + open.originalValue + current.slice(open.token.end);
      textRef.current = nextText;
      setText(nextText);
      previewText(nextText);
      selection = open.token.start + open.originalValue.length;
    }
    setPicker(null);
    const textarea = textareaRef.current;
    textarea?.focus({ preventScroll: true });
    textarea?.setSelectionRange(selection, selection);
    setCaret(selection);
  };
  const closePickerRef = useRef(closePicker);
  closePickerRef.current = closePicker;

  // Live preview: valid JSON recolors the whole app behind the modal as
  // you type; closing it restores the saved theme. A partial hex keeps
  // the last valid preview (amber underline in the editor, no flicker).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!text.trim()) {
        setErrors([]);
        setWarnings([]);
        setLastValid(null);
        setThemePreview(null);
        return;
      }
      const next = parseCustomThemeJson(text);
      const partialHex = findHexTokens(text).some((token) => !token.valid);
      setErrors(
        partialHex
          ? next.errors.filter((error) => !error.includes("must be a hex color"))
          : next.errors,
      );
      if (next.theme) {
        setWarnings(next.warnings);
        setLastValid(next.theme);
        setThemePreview({ light: next.theme.light, dark: next.theme.dark });
      } else if (lastValidRef.current) {
        setThemePreview({
          light: lastValidRef.current.light,
          dark: lastValidRef.current.dark,
        });
      } else {
        setWarnings(next.warnings);
        setThemePreview(null);
      }
    }, 50);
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
          "button:not(:disabled), textarea, input:not([hidden]), [tabindex=\"0\"]",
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
      // Esc with the picker open restores the color from when it opened;
      // a second Esc closes the editor.
      if (pickerRef.current) closePickerRef.current(true);
      else onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      opener?.focus({ preventScroll: true });
    };
  }, []);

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
  const exportJson = async () => {
    const next = parseCustomThemeJson(text);
    if (!next.theme) {
      setErrors(next.errors);
      return;
    }
    const filename = themeDownloadFilename(next.theme.name);
    const contents = `${formatCustomThemeJson(next.theme)}\n`;
    try {
      const api = desktopAPI();
      if (api?.saveDownloadFile) {
        const result = await api.saveDownloadFile(filename, contents);
        if (!result.ok) throw new Error(result.error ?? "save failed");
        markExported();
        return;
      }
      const blob = new Blob([contents], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      markExported();
    } catch {
      flash("Could not save the theme file.");
    }
  };

  return createPortal(
    <div
      className="theme-editor-backdrop"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (picker) closePicker(false);
        else onClose();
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
            <div
              className={
                "theme-json-codewrap" +
                (invalidTokens.length ? " has-partial-hex" : errors.length ? " is-invalid" : "")
              }
            >
              {(editorFocused || picker) && highlightVisible ? (
                <div
                  className="theme-json-line-highlight"
                  aria-hidden
                  style={{
                    top: lineY(highlightLine) + 1,
                    height: metrics.lineHeight - 2,
                  }}
                />
              ) : null}
              <pre
                className="theme-json-backdrop"
                aria-hidden
                style={{ transform: `translate(${-scroll.left}px, ${-scroll.top}px)` }}
              >
                {backdropText}
              </pre>
              <textarea
                ref={textareaRef}
                className="theme-json-input"
                value={text}
                spellCheck={false}
                aria-label="Custom theme JSON"
                aria-invalid={errors.length > 0 || invalidTokens.length > 0}
                rows={16}
                placeholder="Paste theme JSON from an LLM, a T3 Code theme file, or a z8l share link…"
                onChange={(event) => {
                  setText(event.target.value);
                  setCaret(event.target.selectionStart ?? 0);
                }}
                onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
                onScroll={(event) =>
                  setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft })
                }
                onFocus={(event) => {
                  setEditorFocused(true);
                  setCaret(event.currentTarget.selectionStart ?? 0);
                }}
                onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
                onMouseUp={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
                onBlur={() => setEditorFocused(false)}
                onClick={(event) => {
                  if (!event.altKey) return;
                  const token = hexTokenAt(tokens, event.currentTarget.selectionStart ?? 0);
                  if (token?.valid) {
                    event.preventDefault();
                    openPicker(token);
                  }
                }}
              />
              {visibleTokens.map((token) => (
                <span
                  key={`chip-${token.start}-${token.key}`}
                  aria-hidden
                  className={
                    "theme-json-hex-chip" +
                    (!token.valid ? " is-partial" : activeToken?.start === token.start ? " is-active" : "")
                  }
                  style={{
                    left: tokenX(token) - 19,
                    top: lineY(token.line) + 1,
                    width: token.value.length * metrics.charWidth + 25,
                    height: metrics.lineHeight - 2,
                  }}
                />
              ))}
              {visibleTokens.map((token) => (
                <button
                  key={`${token.start}-${token.key}`}
                  type="button"
                  tabIndex={-1}
                  data-hex-picker-trigger=""
                  className={token.valid ? "theme-json-swatch" : "theme-json-swatch is-partial"}
                  style={{
                    left: tokenX(token) - 16,
                    top: lineY(token.line) + (metrics.lineHeight - 12) / 2,
                    background: token.valid ? token.value : "transparent",
                  }}
                  aria-label={token.valid ? `Pick a color for ${token.key}` : `${token.key} is a partial hex`}
                  title={token.valid ? `Pick a color for ${token.key}` : undefined}
                  disabled={!token.valid}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => openPicker(token)}
                />
              ))}
              {visibleInvalidTokens.map((token) => (
                <span
                  key={`underline-${token.start}`}
                  className="theme-json-partial-underline"
                  aria-hidden
                  style={{
                    left: tokenX(token),
                    top: lineY(token.line) + metrics.lineHeight - 3,
                    width: Math.max(token.value.length, 1) * metrics.charWidth,
                  }}
                />
              ))}
              {picker ? (
                <ThemeHexPicker
                  key={`${picker.token.start}-${picker.original}`}
                  tokenKey={picker.token.key}
                  section={picker.token.section}
                  original={picker.original}
                  current={picker.current}
                  anchor={picker.anchor}
                  onChange={applyPickerColor}
                  onKeep={() => closePicker(false)}
                  onError={flash}
                />
              ) : null}
            </div>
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
                    setPicker(null);
                    setText(contents);
                    flash(`Imported ${file.name} — review, then Save`);
                  });
                }}
              />
              <button
                className={"ghost-chip export-morph theme-export-btn" + (exported ? " is-export-success" : "")}
                type="button"
                aria-live="polite"
                onClick={() => void exportJson()}
              >
                {exported ? (
                  <>
                    <Check key="check" className="export-morph-check" size={13} strokeWidth={2.5} aria-hidden /> Exported
                  </>
                ) : (
                  <>
                    <Download key="download" size={13} strokeWidth={1.75} aria-hidden /> Export JSON
                  </>
                )}
              </button>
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
  scheme,
  onClose,
  onAdded,
}: {
  colorTheme: ReturnType<typeof getColorTheme>;
  scheme: ColorScheme;
  onClose: () => void;
  onAdded: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  // Light/dark tabs are a temporary demo: they flip the previewed scheme
  // (and the data-theme attribute CSS keys off) without saving the real
  // color-mode setting, and closing the catalog restores it exactly.
  const [demoScheme, setDemoScheme] = useState<ColorScheme>(scheme);
  useEffect(() => {
    const root = document.documentElement;
    const original = root.getAttribute("data-theme");
    root.setAttribute("data-theme", demoScheme);
    setPreviewScheme(demoScheme);
    window.dispatchEvent(new Event("z8l-theme-change"));
    return () => {
      if (original === "light" || original === "dark") root.setAttribute("data-theme", original);
      else root.removeAttribute("data-theme");
      setPreviewScheme(null);
      window.dispatchEvent(new Event("z8l-theme-change"));
    };
  }, [demoScheme]);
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
      className="theme-editor-backdrop is-catalog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="theme-editor-modal is-catalog" role="dialog" aria-modal="true" aria-label="Theme catalog">
        <div className="theme-editor-head">
          <div>
            <h3>Theme catalog</h3>
            <p>Hover to preview live. Click a theme to add and apply it. Light/dark tabs only demo — your color mode stays put.</p>
          </div>
          <button type="button" className="theme-editor-close" aria-label="Close theme catalog" onClick={onClose}>
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <div className="theme-editor-body">
          <div className="theme-catalog-toolbar">
            <input
              className="settings-text-input theme-catalog-search"
              value={query}
              placeholder="Search themes"
              aria-label="Search theme catalog"
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="theme-catalog-tabs" role="tablist" aria-label="Preview color mode">
              {(["light", "dark"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={demoScheme === tab}
                  className={demoScheme === tab ? "theme-catalog-tab is-active" : "theme-catalog-tab"}
                  onClick={() => setDemoScheme(tab)}
                >
                  {tab === "light" ? (
                    <Sun size={13} strokeWidth={1.75} aria-hidden />
                  ) : (
                    <Moon size={13} strokeWidth={1.75} aria-hidden />
                  )}
                  {tab === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
          </div>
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

