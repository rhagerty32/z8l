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
  /** Full surfaces for built-ins adapted from T3 theme files. */
  palettes?: Record<ColorScheme, ThemePalette>;
  /** Premade catalog theme: browse/add, not shown by default. */
  catalog?: boolean;
};

/** Full custom-theme palette: the four core tokens plus surfaces/text/state. */
export type ThemePalette = ThemeColors & {
  canvas: string;
  list: string;
  thread: string;
  elevated: string;
  text: string;
  textMuted: string;
  textFaint: string;
  border: string;
  hover: string;
  danger: string;
  warning: string;
  success: string;
};

export type SavedCustomTheme = {
  id: string;
  name: string;
  description: string;
  author: string;
  light: ThemePalette;
  dark: ThemePalette;
  createdAt: number;
  updatedAt: number;
};

export type ColorThemeState = {
  presetId: string;
  windowGradient: boolean;
  /** End-stop selected-color mix, 0-100. */
  windowGradientIntensity: number;
  /** Gradient angle in degrees, 0-360. */
  windowGradientAngle: number;
  custom: Record<ColorScheme, ThemeColors>;
  customThemes: SavedCustomTheme[];
  activeCustomThemeId: string | null;
  /**
   * Per-mode theme halves, T3-style: a card id ("preset:<id>",
   * "custom:<id>", or "custom-colors") pinned to light or dark only.
   * Null follows presetId/activeCustomThemeId for that mode.
   */
  modeThemes: Record<ColorScheme, string | null>;
};

export const THEME_PALETTE_FIELDS: { id: keyof ThemePalette; label: string; detail: string }[] = [
  { id: "canvas", label: "Canvas", detail: "Window background behind the sidebar, list, and thread wells." },
  { id: "navigation", label: "Navigation", detail: "Sidebar and window chrome background." },
  { id: "list", label: "Thread list", detail: "Mailbox/thread-list well background." },
  { id: "thread", label: "Thread", detail: "Reading pane background behind messages." },
  { id: "elevated", label: "Elevated", detail: "Cards, popovers, menus, composer, and dialogs." },
  { id: "text", label: "Text", detail: "Primary text on canvas, list, thread, and elevated surfaces." },
  { id: "textMuted", label: "Muted text", detail: "Secondary text: previews, metadata, and quiet labels." },
  { id: "textFaint", label: "Faint text", detail: "Tertiary text, placeholders, timestamps, and quiet icons." },
  { id: "border", label: "Border", detail: "Hairlines and dividers. Keep it close to the surfaces it separates." },
  { id: "hover", label: "Hover", detail: "Row and control hover wash. Usually a surface one step from list/thread." },
  { id: "selected", label: "Selected / accent", detail: "Selected mailbox/thread, focus, links, and the primary action fill (label contrast is auto-corrected)." },
  { id: "presence", label: "Presence", detail: "Unread dots and live marks." },
  { id: "notifications", label: "Notifications", detail: "Sidebar counts and mention-style badges." },
  { id: "danger", label: "Danger", detail: "Errors, destructive actions, and invalid states." },
  { id: "warning", label: "Warning", detail: "Warnings, scheduled/snoozed marks, and caution states." },
  { id: "success", label: "Success", detail: "Confirmations, accepted invites, and positive states." },
];

export const DEFAULT_PALETTES: Record<ColorScheme, ThemePalette> = {
  dark: {
    navigation: "#09090A", selected: "#8DBE9F", presence: "#8DBE9F", notifications: "#62665F",
    canvas: "#09090A", list: "#17181A", thread: "#17181A", elevated: "#121213",
    text: "#F4F2ED", textMuted: "#B7B9B0", textFaint: "#8B8E84", border: "#2A2B2C",
    hover: "#1E1F20", danger: "#FF6B6B", warning: "#E8B84A", success: "#8DBE9F",
  },
  light: {
    navigation: "#F4F2ED", selected: "#3D7A59", presence: "#3D7A59", notifications: "#62665F",
    canvas: "#F4F2ED", list: "#FFFFFF", thread: "#FFFFFF", elevated: "#FFFFFF",
    text: "#1F2124", textMuted: "#62665F", textFaint: "#6B6F66", border: "#DDDAD2",
    hover: "#F1EFE9", danger: "#D1242F", warning: "#B8860B", success: "#3D7A59",
  },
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
    id: "graphite-teal",
    name: "Graphite Teal",
    purpose: "Graphite surfaces, teal accent.",
    dark: { navigation: "#121419", selected: "#2DD4BF", presence: "#2DD4BF", notifications: "#38BDF8" },
    light: { navigation: "#E6EDEB", selected: "#0F766E", presence: "#0F766E", notifications: "#175CD3" },
    palettes: {
      dark: { navigation: "#121419", selected: "#2DD4BF", presence: "#2DD4BF", notifications: "#38BDF8", canvas: "#191B20", list: "#21242B", thread: "#2A2F39", elevated: "#272B33", text: "#F2F4F8", textMuted: "#AEB5C0", textFaint: "#929AA7", border: "#363C47", hover: "#21242B", danger: "#F87171", warning: "#FBBF24", success: "#2DD4BF" },
      light: { navigation: "#E6EDEB", selected: "#0F766E", presence: "#0F766E", notifications: "#175CD3", canvas: "#F3F7F6", list: "#FFFFFF", thread: "#DFF0ED", elevated: "#FFFFFF", text: "#16211E", textMuted: "#4F605A", textFaint: "#74847F", border: "#D2DDDA", hover: "#F3F7F6", danger: "#B42318", warning: "#B54708", success: "#0F766E" },
    },
  },
  {
    id: "monochrome-graphite",
    name: "Monochrome Graphite",
    purpose: "Graphite grays, no hue.",
    dark: { navigation: "#101112", selected: "#E8E8E6", presence: "#D6D6D4", notifications: "#9DB8CC" },
    light: { navigation: "#E8E8E7", selected: "#17181A", presence: "#17181A", notifications: "#175CD3" },
    palettes: {
      dark: { navigation: "#101112", selected: "#E8E8E6", presence: "#D6D6D4", notifications: "#9DB8CC", canvas: "#17181A", list: "#1F2023", thread: "#282A2E", elevated: "#26282C", text: "#F5F5F4", textMuted: "#B2B2B0", textFaint: "#8F8F8D", border: "#36383E", hover: "#1C1D20", danger: "#E08A8A", warning: "#D9B36C", success: "#E8E8E6" },
      light: { navigation: "#E8E8E7", selected: "#17181A", presence: "#17181A", notifications: "#175CD3", canvas: "#F4F4F3", list: "#FFFFFF", thread: "#E8E8E7", elevated: "#FFFFFF", text: "#17181A", textMuted: "#565654", textFaint: "#7C7C7A", border: "#D8D8D6", hover: "#F4F4F3", danger: "#B42318", warning: "#B54708", success: "#17181A" },
    },
  },
  {
    id: "harbor",
    name: "Harbor",
    purpose: "Deep harbor blue with a clear-sky accent.",
    dark: { navigation: "#0D1420", selected: "#93C5FD", presence: "#7DD3FC", notifications: "#F5B942" },
    light: { navigation: "#E7EEF8", selected: "#2563EB", presence: "#0284C7", notifications: "#B45309" },
    palettes: {
      dark: { navigation: "#0D1420", selected: "#93C5FD", presence: "#7DD3FC", notifications: "#F5B942", canvas: "#101827", list: "#162033", thread: "#1B2940", elevated: "#1D2B42", text: "#F2F6FC", textMuted: "#B3C0D1", textFaint: "#93A4BA", border: "#2B3D57", hover: "#1D2B42", danger: "#F87171", warning: "#FBBF24", success: "#6EE7B7" },
      light: { navigation: "#E7EEF8", selected: "#2563EB", presence: "#0284C7", notifications: "#B45309", canvas: "#F2F6FC", list: "#FFFFFF", thread: "#EAF1FB", elevated: "#FFFFFF", text: "#162033", textMuted: "#52647A", textFaint: "#71839A", border: "#D4DEEB", hover: "#EEF4FC", danger: "#B42318", warning: "#B54708", success: "#027A48" },
    },
  },
  {
    id: "monochrome",
    catalog: true,
    name: "Monochrome",
    purpose: "Ink and paper. Quiet chrome, like Linear.",
    dark: {
      navigation: "#101113",
      selected: "#3A3D44",
      presence: "#F4F5F7",
      notifications: "#94979C",
    },
    light: {
      navigation: "#F4F5F7",
      selected: "#C6C8D0",
      presence: "#1C1D21",
      notifications: "#5A5E64",
    },
  },
  {
    id: "night-desk",
    catalog: true,
    name: "Night desk",
    purpose: "Ink navy and teal for late mail, without blowing out the thread.",
    dark: {
      navigation: "#0E1520",
      selected: "#2C5588",
      presence: "#5EEAD4",
      notifications: "#F5B942",
    },
    light: {
      navigation: "#E8EEF6",
      selected: "#8EAFDE",
      presence: "#0F766E",
      notifications: "#B45309",
    },
  },
  {
    id: "greenhouse",
    catalog: true,
    name: "Greenhouse",
    purpose: "Calm greens for deep work and long reading.",
    dark: {
      navigation: "#121A16",
      selected: "#2C6450",
      presence: "#4ADE80",
      notifications: "#A3E635",
    },
    light: {
      navigation: "#E8F0EA",
      selected: "#86C09A",
      presence: "#15803D",
      notifications: "#4D7C0F",
    },
  },
  {
    id: "after-hours",
    catalog: true,
    name: "After hours",
    purpose: "Plum and rose for wrapping the day, not starting it.",
    dark: {
      navigation: "#1A1218",
      selected: "#63345F",
      presence: "#E879F9",
      notifications: "#FB7185",
    },
    light: {
      navigation: "#F3EAF0",
      selected: "#D7A4C6",
      presence: "#A21CAF",
      notifications: "#BE123C",
    },
  },
  {
    id: "newsroom",
    catalog: true,
    name: "Newsroom",
    purpose: "Graphite chrome with a red alert for counts that matter.",
    dark: {
      navigation: "#161616",
      selected: "#3F3F3F",
      presence: "#38BDF8",
      notifications: "#F87171",
    },
    light: {
      navigation: "#F2F2F0",
      selected: "#C9C5B8",
      presence: "#0369A1",
      notifications: "#B91C1C",
    },
  },
  {
    id: "coast",
    catalog: true,
    name: "Coast",
    purpose: "Slate and sea glass. Cool, even, all-day.",
    dark: {
      navigation: "#10181E",
      selected: "#2A6474",
      presence: "#2DD4BF",
      notifications: "#38BDF8",
    },
    light: {
      navigation: "#E7F0F3",
      selected: "#86C0D0",
      presence: "#0F766E",
      notifications: "#0369A1",
    },
  },
  {
    id: "paper-lamp",
    catalog: true,
    name: "Paper lamp",
    purpose: "Warm paper and amber, like a desk lamp after sunset.",
    dark: {
      navigation: "#1C1612",
      selected: "#63462E",
      presence: "#FBBF24",
      notifications: "#FB923C",
    },
    light: {
      navigation: "#F4EDE4",
      selected: "#D2A97A",
      presence: "#B45309",
      notifications: "#C2410C",
    },
  },
  {
    id: "bubblegum", catalog: true, name: "Bubblegum", purpose: "Pink pop, soft edges.",
    dark: { navigation: "#1D1220", selected: "#7A2E5F", presence: "#F472B6", notifications: "#FBBF24" },
    light: { navigation: "#FDF0F6", selected: "#F9A8D4", presence: "#DB2777", notifications: "#B45309" },
  },
  {
    id: "matcha-latte", catalog: true, name: "Matcha Latte", purpose: "Creamy greens, cafe calm.",
    dark: { navigation: "#161A12", selected: "#3F5A2A", presence: "#A3C585", notifications: "#E8B84A" },
    light: { navigation: "#F3F5EA", selected: "#B7CBA0", presence: "#4D7C0F", notifications: "#B45309" },
  },
  {
    id: "sunset-drive", catalog: true, name: "Sunset Drive", purpose: "Orange hour, windows down.",
    dark: { navigation: "#1E130E", selected: "#7C3A1D", presence: "#FB923C", notifications: "#F472B6" },
    light: { navigation: "#FBF0E6", selected: "#F2B183", presence: "#C2410C", notifications: "#BE185D" },
  },
  {
    id: "deep-sea", catalog: true, name: "Deep Sea", purpose: "Abyss blue with a lantern glow.",
    dark: { navigation: "#081A24", selected: "#155E75", presence: "#22D3EE", notifications: "#FACC15" },
    light: { navigation: "#E6F4F8", selected: "#7FC4D8", presence: "#0E7490", notifications: "#A16207" },
  },
  {
    id: "lavender-haze", catalog: true, name: "Lavender Haze", purpose: "Soft purple fog.",
    dark: { navigation: "#171326", selected: "#4C3A7A", presence: "#C4B5FD", notifications: "#F9A8D4" },
    light: { navigation: "#F1EDFB", selected: "#C9BDF2", presence: "#6D28D9", notifications: "#BE185D" },
  },
  {
    id: "citrus-punch", catalog: true, name: "Citrus Punch", purpose: "Lime zing, sunny counts.",
    dark: { navigation: "#1A1A0C", selected: "#5A5A1A", presence: "#D9F99D", notifications: "#FB923C" },
    light: { navigation: "#FAFAE8", selected: "#E3E79A", presence: "#65A30D", notifications: "#C2410C" },
  },
  {
    id: "rosewood", catalog: true, name: "Rosewood", purpose: "Deep rose and polished wood.",
    dark: { navigation: "#1F1214", selected: "#6B2D3B", presence: "#FDA4AF", notifications: "#FBBF24" },
    light: { navigation: "#FAF0F1", selected: "#E3A6B0", presence: "#9F1239", notifications: "#B45309" },
  },
  {
    id: "arctic", catalog: true, name: "Arctic", purpose: "Ice blue, clean air.",
    dark: { navigation: "#0E1A22", selected: "#2A5A74", presence: "#BAE6FD", notifications: "#FDE68A" },
    light: { navigation: "#EDF6FA", selected: "#A8D4E8", presence: "#0369A1", notifications: "#A16207" },
  },
  {
    id: "honeycomb", catalog: true, name: "Honeycomb", purpose: "Amber warmth, busy-bee gold.",
    dark: { navigation: "#1D1708", selected: "#6B5410", presence: "#FCD34D", notifications: "#FB923C" },
    light: { navigation: "#FBF6E0", selected: "#EAD27A", presence: "#A16207", notifications: "#C2410C" },
  },
  {
    id: "ultraviolet", catalog: true, name: "Ultraviolet", purpose: "Electric violet, after dark.",
    dark: { navigation: "#130B24", selected: "#4C1D95", presence: "#A78BFA", notifications: "#22D3EE" },
    light: { navigation: "#F0EAFC", selected: "#C4B5FD", presence: "#6D28D9", notifications: "#0E7490" },
  },
  {
    id: "copper-canyon", catalog: true, name: "Copper Canyon", purpose: "Terracotta walls and late light.",
    dark: { navigation: "#20120D", selected: "#8A3B22", presence: "#FDBA74", notifications: "#FDE68A" },
    light: { navigation: "#FAEEE6", selected: "#E8A17C", presence: "#C2410C", notifications: "#A16207" },
  },
];

const STORAGE_KEY = "z8l-color-theme";
const listeners = new Set<() => void>();

const DEFAULT_STATE: ColorThemeState = {
  presetId: DEFAULT_PRESET_ID,
  windowGradient: false,
  windowGradientIntensity: 62,
  windowGradientAngle: 165,
  custom: {
    light: { ...DEFAULT_COLORS.light },
    dark: { ...DEFAULT_COLORS.dark },
  },
  customThemes: [],
  activeCustomThemeId: null,
  modeThemes: { light: null, dark: null },
};

function clampGradientValue(value: unknown, fallback: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(0, n));
}

let state: ColorThemeState = loadState();

function cloneColors(colors: ThemeColors): ThemeColors {
  return {
    navigation: colors.navigation,
    selected: colors.selected,
    presence: colors.presence,
    notifications: colors.notifications,
  };
}

export function clonePalette(palette: ThemePalette): ThemePalette {
  return { ...palette };
}

export function paletteFromCore(colors: ThemeColors, scheme: ColorScheme): ThemePalette {
  return { ...DEFAULT_PALETTES[scheme], ...cloneColors(colors) };
}

export function slugifyThemeId(name: string): string {
  const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return slug || "custom-theme";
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
  // Pick whichever ink actually contrasts more. A luminance threshold
  // strands mid-tone backgrounds with near-invisible text; choosing by
  // ratio keeps every background at roughly 4.6:1 or better.
  return contrastRatio(background, "#000000") >= contrastRatio(background, "#FFFFFF")
    ? "#000000"
    : "#FFFFFF";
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

function sanitizePalette(input: unknown, scheme: ColorScheme): ThemePalette {
  const fallback = DEFAULT_PALETTES[scheme];
  if (!input || typeof input !== "object") return clonePalette(fallback);
  const row = input as Partial<Record<keyof ThemePalette, unknown>>;
  const out = clonePalette(fallback);
  for (const field of THEME_PALETTE_FIELDS) {
    out[field.id] = parseHex(String(row[field.id] ?? "")) ?? fallback[field.id];
  }
  return out;
}

function sanitizeSavedThemes(input: unknown): SavedCustomTheme[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: SavedCustomTheme[] = [];
  for (const item of input.slice(0, 100)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<SavedCustomTheme>;
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 80) : "";
    if (!name) continue;
    let id = typeof row.id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(row.id) ? row.id : slugifyThemeId(name);
    if (seen.has(id)) id = `${id}-${out.length + 1}`;
    seen.add(id);
    out.push({
      id,
      name,
      description: typeof row.description === "string" ? row.description.slice(0, 240) : "",
      author: typeof row.author === "string" ? row.author.slice(0, 80) : "",
      light: sanitizePalette(row.light, "light"),
      dark: sanitizePalette(row.dark, "dark"),
      createdAt: typeof row.createdAt === "number" ? row.createdAt : Date.now(),
      updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : Date.now(),
    });
  }
  return out;
}

function loadState(): ColorThemeState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE, custom: { light: cloneColors(DEFAULT_COLORS.light), dark: cloneColors(DEFAULT_COLORS.dark) }, customThemes: [], activeCustomThemeId: null, modeThemes: { light: null, dark: null } };
    const parsed = JSON.parse(raw) as Partial<ColorThemeState>;
    // z8l Moss was removed; its users land on the default z8l theme.
    const storedId = parsed.presetId === "z8l-moss" ? DEFAULT_PRESET_ID : parsed.presetId;
    const known =
      storedId === "custom" || (typeof storedId === "string" && COLOR_PRESETS.some((item) => item.id === storedId));
    const customThemes = sanitizeSavedThemes(parsed.customThemes);
    const activeCustomThemeId =
      typeof parsed.activeCustomThemeId === "string" &&
      customThemes.some((theme) => theme.id === parsed.activeCustomThemeId)
        ? parsed.activeCustomThemeId
        : null;
    const validCard = (value: unknown): string | null => {
      if (typeof value !== "string") return null;
      if (value === "custom-colors") return value;
      if (value === "preset:z8l-moss") return `preset:${DEFAULT_PRESET_ID}`;
      if (value.startsWith("preset:") && COLOR_PRESETS.some((p) => p.id === value.slice(7))) return value;
      if (value.startsWith("custom:") && customThemes.some((t) => t.id === value.slice(7))) return value;
      return null;
    };
    return {
      presetId: storedId && known ? storedId : DEFAULT_PRESET_ID,
      windowGradient: parsed.windowGradient === true,
      windowGradientIntensity: clampGradientValue(parsed.windowGradientIntensity, 62, 100),
      windowGradientAngle: clampGradientValue(parsed.windowGradientAngle, 165, 360),
      custom: {
        light: sanitizeColors(parsed.custom?.light, DEFAULT_COLORS.light),
        dark: sanitizeColors(parsed.custom?.dark, DEFAULT_COLORS.dark),
      },
      customThemes,
      activeCustomThemeId,
      modeThemes: {
        light: validCard(parsed.modeThemes?.light),
        dark: validCard(parsed.modeThemes?.dark),
      },
    };
  } catch {
    return {
      ...DEFAULT_STATE,
      custom: { light: cloneColors(DEFAULT_COLORS.light), dark: cloneColors(DEFAULT_COLORS.dark) },
      customThemes: [],
      activeCustomThemeId: null,
      modeThemes: { light: null, dark: null },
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

/** Re-read the color theme after a remote settings apply. */
export function reloadColorTheme() {
  state = loadState();
  applyColorTheme();
  emit();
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

// Temporary light/dark demo (theme catalog tabs). Overrides the resolved
// scheme for preview only; never touches the saved color-mode setting.
let previewScheme: ColorScheme | null = null;

export function setPreviewScheme(scheme: ColorScheme | null) {
  previewScheme = scheme;
  applyColorTheme();
  emit();
}

export function activeScheme(): ColorScheme {
  if (previewScheme) return previewScheme;
  if (typeof document !== "undefined") {
    const attr = document.documentElement.getAttribute("data-theme");
    if (attr === "light" || attr === "dark") return attr;
  }
  return schemeFromMode("system");
}

/** Card id that owns a mode: the pinned half, else the legacy selection. */
export function effectiveThemeCardId(
  next: ColorThemeState = state,
  scheme: ColorScheme = activeScheme(),
): string {
  const pinned = next.modeThemes?.[scheme];
  if (pinned) return pinned;
  if (next.presetId === "custom") {
    return next.activeCustomThemeId ? `custom:${next.activeCustomThemeId}` : "custom-colors";
  }
  return `preset:${next.presetId}`;
}

function cardColors(next: ColorThemeState, cardId: string, scheme: ColorScheme): ThemeColors | null {
  if (cardId === "custom-colors") return cloneColors(next.custom[scheme]);
  if (cardId.startsWith("preset:")) {
    const preset = getPreset(cardId.slice(7));
    return preset ? cloneColors(preset[scheme]) : null;
  }
  if (cardId.startsWith("custom:")) {
    const theme = next.customThemes.find((item) => item.id === cardId.slice(7));
    return theme ? cloneColors(theme[scheme]) : null;
  }
  return null;
}

function cardPalette(next: ColorThemeState, cardId: string, scheme: ColorScheme): ThemePalette | null {
  if (cardId === "custom-colors") return paletteFromCore(next.custom[scheme], scheme);
  if (cardId.startsWith("preset:")) {
    const preset = getPreset(cardId.slice(7));
    return preset?.palettes ? clonePalette(preset.palettes[scheme]) : null;
  }
  if (cardId.startsWith("custom:")) {
    const theme = next.customThemes.find((item) => item.id === cardId.slice(7));
    return theme ? clonePalette(theme[scheme]) : null;
  }
  return null;
}

export function resolveColors(
  next: ColorThemeState = state,
  scheme: ColorScheme = activeScheme(),
): ThemeColors {
  const palette = resolvePalette(next, scheme);
  if (palette) return cloneColors(palette);
  const pinned = next.modeThemes?.[scheme];
  if (pinned) {
    const colors = cardColors(next, pinned, scheme);
    if (colors) return colors;
  }
  if (next.presetId === "custom") return cloneColors(next.custom[scheme]);
  const preset = getPreset(next.presetId) ?? COLOR_PRESETS[0];
  return cloneColors(preset[scheme]);
}

let themePreview: Record<ColorScheme, ThemePalette> | null = null;

/** Live-preview a parsed theme without persisting it. Null restores the saved theme. */
export function setThemePreview(palettes: Record<ColorScheme, ThemePalette> | null) {
  themePreview = palettes
    ? { light: clonePalette(palettes.light), dark: clonePalette(palettes.dark) }
    : null;
  applyColorTheme();
  emit();
}

export function resolvePalette(
  next: ColorThemeState = state,
  scheme: ColorScheme = activeScheme(),
): ThemePalette | null {
  if (themePreview) return clonePalette(themePreview[scheme]);
  const pinned = next.modeThemes?.[scheme];
  if (pinned) return cardPalette(next, pinned, scheme);
  if (next.presetId !== "custom") {
    const preset = getPreset(next.presetId);
    return preset?.palettes ? clonePalette(preset.palettes[scheme]) : null;
  }
  const active = next.customThemes.find((theme) => theme.id === next.activeCustomThemeId);
  if (active) return clonePalette(active[scheme]);
  return paletteFromCore(next.custom[scheme], scheme);
}

/**
 * Apply a theme card. With a scheme, pin it to that mode only (T3's
 * light/dark orb pick); without, use it for both modes.
 */
export function applyThemeCard(cardId: string, scheme?: ColorScheme) {
  if (!cardColors(state, cardId, scheme ?? "dark")) return;
  if (scheme) {
    commit({ ...state, modeThemes: { ...state.modeThemes, [scheme]: cardId } });
    return;
  }
  const base = { ...state, modeThemes: { light: null, dark: null } };
  if (cardId.startsWith("preset:")) {
    commit({ ...base, presetId: cardId.slice(7), activeCustomThemeId: null });
  } else if (cardId.startsWith("custom:")) {
    const theme = state.customThemes.find((item) => item.id === cardId.slice(7));
    if (!theme) return;
    commit({
      ...base,
      presetId: "custom",
      activeCustomThemeId: theme.id,
      custom: { light: cloneColors(theme.light), dark: cloneColors(theme.dark) },
    });
  } else {
    commit({ ...base, presetId: "custom", activeCustomThemeId: null });
  }
}

function commit(next: ColorThemeState) {
  themePreview = null;
  state = next;
  persist();
  applyColorTheme();
  emit();
}

export function setColorPreset(id: string) {
  if (id !== "custom" && !COLOR_PRESETS.some((item) => item.id === id)) return;
  commit({ ...state, presetId: id, modeThemes: { light: null, dark: null } });
}

export function setWindowGradient(on: boolean) {
  commit({ ...state, windowGradient: on });
}

/** Live-preview + persist gradient intensity/angle from the sliders. */
export function setWindowGradientSettings(intensity: number, angle: number) {
  commit({
    ...state,
    windowGradientIntensity: clampGradientValue(intensity, state.windowGradientIntensity, 100),
    windowGradientAngle: clampGradientValue(angle, state.windowGradientAngle, 360),
  });
}

/** Editing one mode's core colors must not disturb the other mode or drop
 *  a full palette's surfaces: the other mode gets pinned to whatever it
 *  currently shows, and a palette-backed theme forks into an editable
 *  saved copy carrying the edit. */
function editCoreColors(scheme: ColorScheme, colors: ThemeColors) {
  const other: ColorScheme = scheme === "dark" ? "light" : "dark";
  const owner = effectiveThemeCardId(state, scheme);
  const palette = resolvePalette(state, scheme);
  const modeThemes = {
    ...state.modeThemes,
    [other]: state.modeThemes[other] ?? effectiveThemeCardId(state, other),
  };
  if (palette && owner !== "custom-colors") {
    const edited: ThemePalette = { ...palette, ...cloneColors(colors) };
    if (owner.startsWith("custom:")) {
      const id = owner.slice(7);
      commit({
        ...state,
        modeThemes: { ...modeThemes, [scheme]: owner },
        customThemes: state.customThemes.map((theme) =>
          theme.id === id ? { ...theme, [scheme]: edited, updatedAt: Date.now() } : theme,
        ),
      });
      return;
    }
    const preset = owner.startsWith("preset:") ? getPreset(owner.slice(7)) : null;
    const baseName = `${preset?.name ?? "Custom"} custom`;
    let id = slugifyThemeId(baseName);
    let suffix = 2;
    while (state.customThemes.some((theme) => theme.id === id)) {
      id = `${slugifyThemeId(baseName).slice(0, 60)}-${suffix++}`;
    }
    const otherPalette =
      resolvePalette(state, other) ?? paletteFromCore(resolveColors(state, other), other);
    const fork: SavedCustomTheme = {
      id,
      name: baseName.slice(0, 80),
      description: "",
      author: "",
      light: scheme === "light" ? edited : otherPalette,
      dark: scheme === "dark" ? edited : otherPalette,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    commit({
      ...state,
      modeThemes: { ...modeThemes, [scheme]: `custom:${id}` },
      customThemes: [...state.customThemes, fork],
    });
    return;
  }
  commit({
    ...state,
    presetId: "custom",
    activeCustomThemeId: null,
    modeThemes: { ...modeThemes, [scheme]: null },
    custom: { ...state.custom, [scheme]: cloneColors(colors) },
  });
}

export function setColorToken(token: ColorToken, hex: string, scheme: ColorScheme = activeScheme()) {
  const parsed = parseHex(hex);
  if (!parsed) return;
  editCoreColors(scheme, { ...resolveColors(state, scheme), [token]: parsed });
}

export function applyImportedColors(colors: ThemeColors) {
  editCoreColors(activeScheme(), colors);
}

export function surpriseColors() {
  const hue = Math.floor(Math.random() * 360);
  const palettes = paletteFromHue(hue);
  commit({
    ...state,
    presetId: "custom",
    activeCustomThemeId: null,
    modeThemes: { light: null, dark: null },
    custom: palettes,
  });
}

export type CustomThemeInput = {
  id?: string;
  name: string;
  description?: string;
  author?: string;
  light: ThemePalette;
  dark: ThemePalette;
};

/** Save (or update by id) a named theme and apply it. Returns the saved theme. */
export function saveCustomTheme(input: CustomThemeInput, options?: { apply?: boolean }): SavedCustomTheme {
  const name = input.name.trim().slice(0, 80) || "Custom theme";
  const id = input.id && /^[a-z0-9][a-z0-9-]{0,63}$/.test(input.id) ? input.id : slugifyThemeId(name);
  const existing = state.customThemes.find((theme) => theme.id === id);
  const saved: SavedCustomTheme = {
    id,
    name,
    description: (input.description ?? "").slice(0, 240),
    author: (input.author ?? "").slice(0, 80),
    light: sanitizePalette(input.light, "light"),
    dark: sanitizePalette(input.dark, "dark"),
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
  if (options?.apply === false) {
    // Catalog add: library only, current selection untouched.
    commit({
      ...state,
      customThemes: existing
        ? state.customThemes.map((theme) => (theme.id === id ? saved : theme))
        : [...state.customThemes, saved],
    });
    return saved;
  }
  const pinned = Object.values(state.modeThemes).includes(`custom:${id}`);
  commit({
    ...state,
    // Editing a theme pinned to one mode keeps that pairing; a new or
    // unpinned save applies to both modes, as before.
    presetId: pinned ? state.presetId : "custom",
    activeCustomThemeId: pinned ? state.activeCustomThemeId : id,
    modeThemes: pinned ? state.modeThemes : { light: null, dark: null },
    customThemes: existing
      ? state.customThemes.map((theme) => (theme.id === id ? saved : theme))
      : [...state.customThemes, saved],
  });
  return saved;
}

export function applyCustomTheme(id: string) {
  const theme = state.customThemes.find((item) => item.id === id);
  if (!theme) return;
  commit({
    ...state,
    presetId: "custom",
    activeCustomThemeId: id,
    modeThemes: { light: null, dark: null },
    custom: { light: cloneColors(theme.light), dark: cloneColors(theme.dark) },
  });
}

export function duplicateCustomTheme(id: string): SavedCustomTheme | null {
  const theme = state.customThemes.find((item) => item.id === id);
  if (!theme) return null;
  let copyId = `${id}-copy`;
  let n = 2;
  while (state.customThemes.some((item) => item.id === copyId)) copyId = `${id}-copy-${n++}`;
  const copy: SavedCustomTheme = {
    ...theme,
    id: copyId.slice(0, 64),
    name: `${theme.name} copy`.slice(0, 80),
    light: clonePalette(theme.light),
    dark: clonePalette(theme.dark),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  commit({ ...state, customThemes: [...state.customThemes, copy] });
  return copy;
}

export function deleteCustomTheme(id: string) {
  if (!state.customThemes.some((theme) => theme.id === id)) return;
  const wasActive = state.activeCustomThemeId === id;
  commit({
    ...state,
    customThemes: state.customThemes.filter((theme) => theme.id !== id),
    activeCustomThemeId: wasActive ? null : state.activeCustomThemeId,
    // Deleting the selected theme lands back on the default, never on
    // leftover custom colors; the defaults always remain.
    presetId: wasActive && state.presetId === "custom" ? DEFAULT_PRESET_ID : state.presetId,
    modeThemes: {
      light: state.modeThemes.light === `custom:${id}` ? `preset:${DEFAULT_PRESET_ID}` : state.modeThemes.light,
      dark: state.modeThemes.dark === `custom:${id}` ? `preset:${DEFAULT_PRESET_ID}` : state.modeThemes.dark,
    },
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
  const palette = resolvePalette(next, scheme);
  const extendedVars: Record<string, string> = palette
    ? {
        "--bg": palette.canvas,
        "--bg-list": palette.list,
        "--bg-thread": palette.thread,
        "--bg-card": palette.elevated,
        "--bg-elev": palette.elevated,
        "--text": palette.text,
        "--text-1": palette.text,
        "--text-2": palette.textMuted,
        "--text-3": palette.textFaint,
        "--border": palette.border,
        "--hover": palette.hover,
        "--danger": palette.danger,
        "--destructive": palette.danger,
        "--sched": palette.warning,
        "--success": palette.success,
        "--background": palette.canvas,
        "--foreground": palette.text,
        "--card": palette.elevated,
        "--card-foreground": palette.text,
        "--popover": palette.elevated,
        "--popover-foreground": palette.text,
        "--muted-foreground": palette.textMuted,
        "--input": palette.border,
        "--focus-accent": palette.presence,
        "--nav-active": palette.elevated,
        "--row-selected": palette.hover,
        "--row-unread": palette.hover,
        "--text-muted": palette.textMuted,
        "--sidebar-ring": palette.presence,
        "--sidebar-border": palette.border,
      }
    : {};
  for (const name of [
    "--bg", "--bg-list", "--bg-thread", "--bg-card", "--bg-elev", "--text", "--text-1",
    "--text-2", "--text-3", "--border", "--hover", "--danger", "--destructive", "--sched",
    "--success", "--background", "--foreground", "--card", "--card-foreground", "--popover",
    "--popover-foreground", "--muted-foreground", "--input", "--focus-accent",
    "--nav-active", "--row-selected", "--row-unread", "--text-muted",
    "--sidebar-ring", "--sidebar-border",
  ]) {
    if (extendedVars[name]) root.style.setProperty(name, extendedVars[name]);
    else root.style.removeProperty?.(name);
  }
  if (palette) {
    const warningRgb = hexToRgb(palette.warning);
    if (warningRgb) root.style.setProperty("--sched-soft", `rgba(${warningRgb.r}, ${warningRgb.g}, ${warningRgb.b}, 0.18)`);
  } else {
    root.style.removeProperty?.("--sched-soft");
  }
  if (next.windowGradient) root.setAttribute("data-window-gradient", "true");
  else root.removeAttribute("data-window-gradient");
  root.style.setProperty("--window-gradient-angle", `${next.windowGradientAngle}deg`);
  root.style.setProperty("--window-gradient-mix", `${next.windowGradientIntensity}%`);
  root.style.setProperty("--window-gradient-nav-mix", `${100 - next.windowGradientIntensity}%`);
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
