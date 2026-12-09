export type ColorScheme = "light" | "dark";

export type ThemeColors = {
  navigation: string;
  selected: string;
  presence: string;
  notifications: string;
};

export type ColorToken = keyof ThemeColors;

export type ColorPreset = {
  id: string;
  name: string;
  purpose: string;
  light: ThemeColors;
  dark: ThemeColors;
};

export type ColorThemeState = {
  presetId: string;
  windowGradient: boolean;
  custom: Record<ColorScheme, ThemeColors>;
};

export const COLOR_TOKENS: { id: ColorToken; label: string; detail: string }[] = [
  { id: "navigation", label: "System navigation", detail: "Sidebar and window chrome." },
  { id: "selected", label: "Selected items", detail: "The mailbox or thread you are in." },
  { id: "presence", label: "Presence indication", detail: "Unread dots and live marks." },
  { id: "notifications", label: "Notifications", detail: "Sidebar counts and mention-style badges." },
];

export const DEFAULT_PRESET_ID = "z8l";

export const DEFAULT_COLORS: Record<ColorScheme, ThemeColors> = {
  dark: {
    navigation: "#09090A",
    selected: "#8DBE9F",
    presence: "#8DBE9F",
    notifications: "#62665F",
  },
  light: {
    navigation: "#F4F2ED",
    selected: "#3D7A59",
    presence: "#3D7A59",
    notifications: "#62665F",
  },
};

export const COLOR_PRESETS: ColorPreset[] = [
  {
    id: "z8l",
    name: "z8l",
    purpose: "Paper, graphite, and moss.",
    light: DEFAULT_COLORS.light,
    dark: DEFAULT_COLORS.dark,
  },
  {
    id: "monochrome",
    name: "Monochrome",
    purpose: "Ink and paper. Quiet chrome, like Linear.",
    dark: {
      navigation: "#101113",
      selected: "#2A2C31",
      presence: "#F4F5F7",
      notifications: "#94979C",
    },
    light: {
      navigation: "#F4F5F7",
      selected: "#E4E5EA",
      presence: "#1C1D21",
      notifications: "#5A5E64",
    },
  },
  {
    id: "night-desk",
    name: "Night desk",
    purpose: "Ink navy and teal for late mail, without blowing out the thread.",
    dark: {
      navigation: "#0E1520",
      selected: "#1E3A5F",
      presence: "#5EEAD4",
      notifications: "#F5B942",
    },
    light: {
      navigation: "#E8EEF6",
      selected: "#C5D4EA",
      presence: "#0F766E",
      notifications: "#B45309",
    },
  },
  {
    id: "greenhouse",
    name: "Greenhouse",
    purpose: "Calm greens for deep work and long reading.",
    dark: {
      navigation: "#121A16",
      selected: "#1E3D32",
      presence: "#4ADE80",
      notifications: "#A3E635",
    },
    light: {
      navigation: "#E8F0EA",
      selected: "#C5D9CC",
      presence: "#15803D",
      notifications: "#4D7C0F",
    },
  },
  {
    id: "after-hours",
    name: "After hours",
    purpose: "Plum and rose for wrapping the day, not starting it.",
    dark: {
      navigation: "#1A1218",
      selected: "#3D2240",
      presence: "#E879F9",
      notifications: "#FB7185",
    },
    light: {
      navigation: "#F3EAF0",
      selected: "#E4CDE0",
      presence: "#A21CAF",
      notifications: "#BE123C",
    },
  },
  {
    id: "newsroom",
    name: "Newsroom",
    purpose: "Graphite chrome with a red alert for counts that matter.",
    dark: {
      navigation: "#161616",
      selected: "#2C2C2C",
      presence: "#38BDF8",
      notifications: "#F87171",
    },
    light: {
      navigation: "#F2F2F0",
      selected: "#E2E0D8",
      presence: "#0369A1",
      notifications: "#B91C1C",
    },
  },
  {
    id: "coast",
    name: "Coast",
    purpose: "Slate and sea glass. Cool, even, all-day.",
    dark: {
      navigation: "#10181E",
      selected: "#1A3A45",
      presence: "#2DD4BF",
      notifications: "#38BDF8",
    },
    light: {
      navigation: "#E7F0F3",
      selected: "#C5D9E0",
      presence: "#0F766E",
      notifications: "#0369A1",
    },
  },
  {
    id: "signal",
    name: "Signal",
    purpose: "High contrast marks. Built so presence and alerts stay distinct.",
    dark: {
      navigation: "#0A0A0A",
      selected: "#1D4ED8",
      presence: "#FBBF24",
      notifications: "#FB923C",
    },
    light: {
      navigation: "#FFFFFF",
      selected: "#DBEAFE",
      presence: "#B45309",
      notifications: "#C2410C",
    },
  },
  {
    id: "paper-lamp",
    name: "Paper lamp",
    purpose: "Warm paper and amber, like a desk lamp after sunset.",
    dark: {
      navigation: "#1C1612",
      selected: "#3F2E22",
      presence: "#FBBF24",
      notifications: "#FB923C",
    },
    light: {
      navigation: "#F4EDE4",
      selected: "#E6D3C0",
      presence: "#B45309",
      notifications: "#C2410C",
    },
  },
];

const STORAGE_KEY = "z8l-color-theme";
const listeners = new Set<() => void>();

const DEFAULT_STATE: ColorThemeState = {
  presetId: DEFAULT_PRESET_ID,
  windowGradient: false,
  custom: {
    light: { ...DEFAULT_COLORS.light },
    dark: { ...DEFAULT_COLORS.dark },
  },
};

let state: ColorThemeState = loadState();

function cloneColors(colors: ThemeColors): ThemeColors {
  return {
    navigation: colors.navigation,
    selected: colors.selected,
    presence: colors.presence,
    notifications: colors.notifications,
  };
}

export function parseHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(raw)) return `#${raw.slice(0, 6).toUpperCase()}`;
  return null;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const parsed = parseHex(hex);
  if (!parsed) return null;
  const value = Number.parseInt(parsed.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

function channelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const r = channelToLinear(rgb.r);
  const g = channelToLinear(rgb.g);
  const b = channelToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

export function contrastFg(background: string): string {
  return relativeLuminance(background) > 0.4 ? "#1A1A1A" : "#F4F4F4";
}

export function tintedFieldBackground(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return "transparent";
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.16)`;
}

/** A selected color with almost no hue. Monochrome, graphite, and a gray custom theme. */
export function accentIsGrayish(hex: string): boolean {
  const hsl = hexToHsl(hex);
  if (!hsl) return false;
  return hsl.s < 16;
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  return { h, s: s * 100, l: l * 100 };
}

export function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = light - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

/** Surfaces a primary button can sit on: popover/list, app background, card. */
export const ACTION_SURFACES: Record<ColorScheme, string[]> = {
  light: ["#FFFFFF", "#F4F2ED", "#FBFAF7"],
  dark: ["#121213", "#09090A"],
};

/** Minimums the primary button must clear on every theme. */
export const ACTION_MIN_LABEL = 4.5;
export const ACTION_MIN_SURFACE = 3;

export type ActionPalette = {
  /** Fill, hover and pressed fills. */
  bg: string;
  hover: string;
  press: string;
  /** Label on any of the three fills. */
  ink: string;
  /** Accent-tinted text on the surfaces (for "Delivered" and similar). */
  text: string;
  /** True when the accent has no usable hue (Monochrome), so the fill is solid ink. */
  mono: boolean;
};

const ACTION_INK_LIGHT = "#FFFFFF";
const ACTION_INK_DARK = "#111214";
const MONO_FILL: Record<ColorScheme, string> = { light: "#1C1D21", dark: "#F4F5F7" };

function chroma(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return (Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b)) / 255;
}

function minSurfaceContrast(fill: string, scheme: ColorScheme): number {
  return Math.min(...ACTION_SURFACES[scheme].map((surface) => contrastRatio(fill, surface)));
}

function shiftLightness(hex: string, delta: number): string {
  const hsl = hexToHsl(hex);
  if (!hsl) return hex;
  return hslToHex(hsl.h, hsl.s, Math.max(0, Math.min(100, hsl.l + delta)));
}

function fillWorks(fill: string, ink: string, scheme: ColorScheme): boolean {
  return contrastRatio(fill, ink) >= ACTION_MIN_LABEL && minSurfaceContrast(fill, scheme) >= ACTION_MIN_SURFACE;
}

/**
 * Primary-button colors from the theme's accent (`selected`). Keeps the hue, picks a white or near-black
 * label, and moves lightness only as far as needed (darker in light mode, lighter in dark mode) until the
 * label is at least 4.5:1 and the fill at least 3:1 against every surface. A hueless accent such as
 * Monochrome gets a solid ink fill (near-black in light, near-white in dark) with the inverse label.
 */
export function actionPalette(accent: string, scheme: ColorScheme): ActionPalette {
  const base = parseHex(accent) ?? DEFAULT_COLORS[scheme].selected;
  const mono = chroma(base) < 0.06;
  const step = scheme === "light" ? -1 : 1;
  let bg = MONO_FILL[scheme];
  let ink = scheme === "light" ? ACTION_INK_LIGHT : ACTION_INK_DARK;
  if (!mono) {
    // Try both labels, best raw contrast first; keep the one that needs the smallest lightness change.
    const inks = [ACTION_INK_LIGHT, ACTION_INK_DARK].sort((a, b) => contrastRatio(base, b) - contrastRatio(base, a));
    let best: { bg: string; ink: string; moved: number } | null = null;
    for (const candidate of inks) {
      for (let moved = 0; moved <= 100; moved += 1) {
        const fill = shiftLightness(base, step * moved);
        if (fillWorks(fill, candidate, scheme)) {
          if (!best || moved < best.moved) best = { bg: fill, ink: candidate, moved };
          break;
        }
      }
    }
    if (best) {
      bg = best.bg;
      ink = best.ink;
    }
  }
  // Hover and pressed step away from the label first (more label contrast); if that would break the
  // surface rule, they step the other way. Both always clear the same minimums as the fill.
  const away = ink === ACTION_INK_LIGHT ? -1 : 1;
  const pick = (delta: number, avoid: string[], dirs: number[]) => {
    for (const dir of dirs) {
      for (let d = delta; d >= 2; d -= 1) {
        const next = shiftLightness(bg, dir * d);
        if (!avoid.includes(next) && fillWorks(next, ink, scheme)) return next;
      }
    }
    return bg;
  };
  const hover = pick(mono ? 8 : 5, [bg], [away, -away]);
  // Pressed reads as "pushed in": the opposite way from hover when that still passes.
  const press = pick(mono ? 10 : 6, [bg, hover], [-away, away]);
  let text = bg;
  for (let moved = 0; moved <= 100 && minSurfaceContrast(text, scheme) < ACTION_MIN_LABEL; moved += 1) {
    text = shiftLightness(bg, step * moved);
  }
  return { bg, hover, press, ink, text, mono };
}

export function paletteFromHue(hue: number): Record<ColorScheme, ThemeColors> {
  const h = ((hue % 360) + 360) % 360;
  const presenceH = (h + 148) % 360;
  const notifyH = (h + 38) % 360;
  return {
    dark: {
      navigation: hslToHex(h, 14, 9),
      selected: hslToHex(h, 32, 24),
      presence: hslToHex(presenceH, 72, 58),
      notifications: hslToHex(notifyH, 78, 62),
    },
    light: {
      navigation: hslToHex(h, 18, 94),
      selected: hslToHex(h, 28, 86),
      presence: hslToHex(presenceH, 62, 32),
      notifications: hslToHex(notifyH, 72, 38),
    },
  };
}

export function parseThemeExport(raw: string): ThemeColors | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<ThemeColors>;
      const navigation = parseHex(String(parsed.navigation ?? ""));
      const selected = parseHex(String(parsed.selected ?? ""));
      const presence = parseHex(String(parsed.presence ?? ""));
      const notifications = parseHex(String(parsed.notifications ?? ""));
      if (!navigation || !selected || !presence || !notifications) return null;
      return { navigation, selected, presence, notifications };
    } catch {
      return null;
    }
  }
  const parts = trimmed.split(/[,\s]+/).filter(Boolean);
  if (parts.length < 4) return null;
  const navigation = parseHex(parts[0]);
  const selected = parseHex(parts[1]);
  const presence = parseHex(parts[2]);
  const notifications = parseHex(parts[3]);
  if (!navigation || !selected || !presence || !notifications) return null;
  return { navigation, selected, presence, notifications };
}

export function formatThemeExport(colors: ThemeColors): string {
  return `${colors.navigation},${colors.selected},${colors.presence},${colors.notifications}`;
}

function sanitizeColors(input: unknown, fallback: ThemeColors): ThemeColors {
  if (!input || typeof input !== "object") return cloneColors(fallback);
  const row = input as Partial<ThemeColors>;
  return {
    navigation: parseHex(String(row.navigation ?? "")) ?? fallback.navigation,
    selected: parseHex(String(row.selected ?? "")) ?? fallback.selected,
    presence: parseHex(String(row.presence ?? "")) ?? fallback.presence,
    notifications: parseHex(String(row.notifications ?? "")) ?? fallback.notifications,
  };
}

function loadState(): ColorThemeState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE, custom: { light: cloneColors(DEFAULT_COLORS.light), dark: cloneColors(DEFAULT_COLORS.dark) } };
    const parsed = JSON.parse(raw) as Partial<ColorThemeState>;
    const storedId = parsed.presetId;
    const known =
      storedId === "custom" || (typeof storedId === "string" && COLOR_PRESETS.some((item) => item.id === storedId));
    return {
      presetId: storedId && known ? storedId : DEFAULT_PRESET_ID,
      windowGradient: parsed.windowGradient === true,
      custom: {
        light: sanitizeColors(parsed.custom?.light, DEFAULT_COLORS.light),
        dark: sanitizeColors(parsed.custom?.dark, DEFAULT_COLORS.dark),
      },
    };
  } catch {
    return {
      ...DEFAULT_STATE,
      custom: { light: cloneColors(DEFAULT_COLORS.light), dark: cloneColors(DEFAULT_COLORS.dark) },
    };
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getColorTheme() {
  return state;
}

export function subscribeColorTheme(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPreset(id: string): ColorPreset | undefined {
  return COLOR_PRESETS.find((item) => item.id === id);
}

export function schemeFromMode(mode: "system" | "light" | "dark"): ColorScheme {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  }
  return "dark";
}

export function activeScheme(): ColorScheme {
  if (typeof document !== "undefined") {
    const attr = document.documentElement.getAttribute("data-theme");
    if (attr === "light" || attr === "dark") return attr;
  }
  return schemeFromMode("system");
}

export function resolveColors(
  next: ColorThemeState = state,
  scheme: ColorScheme = activeScheme(),
): ThemeColors {
  if (next.presetId === "custom") return cloneColors(next.custom[scheme]);
  const preset = getPreset(next.presetId) ?? COLOR_PRESETS[0];
  return cloneColors(preset[scheme]);
}

function commit(next: ColorThemeState) {
  state = next;
  persist();
  applyColorTheme();
  emit();
}

export function setColorPreset(id: string) {
  if (id !== "custom" && !COLOR_PRESETS.some((item) => item.id === id)) return;
  commit({ ...state, presetId: id });
}

export function setWindowGradient(on: boolean) {
  commit({ ...state, windowGradient: on });
}

export function setColorToken(token: ColorToken, hex: string, scheme: ColorScheme = activeScheme()) {
  const parsed = parseHex(hex);
  if (!parsed) return;
  const current = resolveColors(state, scheme);
  commit({
    ...state,
    presetId: "custom",
    custom: {
      ...state.custom,
      [scheme]: { ...current, [token]: parsed },
    },
  });
}

export function applyImportedColors(colors: ThemeColors) {
  const scheme = activeScheme();
  commit({
    ...state,
    presetId: "custom",
    custom: {
      ...state.custom,
      [scheme]: cloneColors(colors),
    },
  });
}

export function surpriseColors() {
  const hue = Math.floor(Math.random() * 360);
  const palettes = paletteFromHue(hue);
  commit({
    ...state,
    presetId: "custom",
    custom: palettes,
  });
}

export function applyColorTheme(next: ColorThemeState = state) {
  if (typeof document === "undefined") return;
  const scheme = activeScheme();
  const colors = resolveColors(next, scheme);
  const root = document.documentElement;
  const navFg = contrastFg(colors.navigation);
  const selectedFg = contrastFg(colors.selected);
  const presenceRgb = hexToRgb(colors.presence);
  const selectedRgb = hexToRgb(colors.selected);
  root.style.setProperty("--theme-nav", colors.navigation);
  root.style.setProperty("--theme-selected", colors.selected);
  root.style.setProperty("--theme-presence", colors.presence);
  root.style.setProperty("--theme-notify", colors.notifications);
  root.style.setProperty("--theme-nav-fg", navFg);
  root.style.setProperty("--theme-selected-fg", selectedFg);
  root.style.setProperty("--shell-bg", colors.navigation);
  root.style.setProperty("--bg-sidebar", colors.navigation);
  root.style.setProperty("--sidebar", colors.navigation);
  root.style.setProperty("--sidebar-foreground", navFg);
  root.style.setProperty("--sidebar-primary", colors.selected);
  root.style.setProperty("--sidebar-primary-foreground", selectedFg);
  root.style.setProperty("--sidebar-accent", colors.selected);
  root.style.setProperty("--sidebar-accent-foreground", selectedFg);
  if (selectedRgb) {
    const wash = `rgba(${selectedRgb.r}, ${selectedRgb.g}, ${selectedRgb.b}, 0.2)`;
    const tint = `rgba(${selectedRgb.r}, ${selectedRgb.g}, ${selectedRgb.b}, 0.1)`;
    // A light selected token (the moss accent) would otherwise paint the whole row. Dark surface tokens stay strong.
    const lightSelected = relativeLuminance(colors.selected) > 0.35;
    root.style.setProperty("--selected-strength", lightSelected ? "22%" : "58%");
    root.style.setProperty("--selected-strength-hover", lightSelected ? "34%" : "82%");
    root.style.setProperty(
      "--selected",
      `rgba(${selectedRgb.r}, ${selectedRgb.g}, ${selectedRgb.b}, ${lightSelected ? 0.18 : 0.42})`,
    );
    root.style.setProperty("--accent", colors.selected);
    root.style.setProperty("--accent-soft", wash);
    root.style.setProperty("--accent-fg", selectedFg);
    root.style.setProperty("--accent-foreground", selectedFg);
    root.style.setProperty("--unread-bg", tint);
    root.style.setProperty("--ring", colors.selected);
  }
  const action = actionPalette(colors.selected, scheme);
  root.style.setProperty("--action", action.bg);
  root.style.setProperty("--action-hover", action.hover);
  root.style.setProperty("--action-press", action.press);
  root.style.setProperty("--action-ink", action.ink);
  root.style.setProperty("--action-text", action.text);
  root.style.setProperty("--unread-accent", colors.presence);
  if (presenceRgb) {
    const wash = `rgba(${presenceRgb.r}, ${presenceRgb.g}, ${presenceRgb.b}, 0.22)`;
    root.style.setProperty("--unread-accent-bg", wash);
    root.style.setProperty(
      "--unread-row-bg",
      root.dataset.unreadBg === "1" ? wash : "transparent",
    );
  }
  if (next.windowGradient) root.setAttribute("data-window-gradient", "true");
  else root.removeAttribute("data-window-gradient");
}

if (typeof window !== "undefined") {
  const refresh = () => {
    applyColorTheme();
    emit();
  };
  window.addEventListener("z8l-theme-change", refresh);
  if (typeof window.matchMedia === "function") {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refresh);
    window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", refresh);
  }
  applyColorTheme();
}
