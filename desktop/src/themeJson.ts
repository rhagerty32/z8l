import {
  DEFAULT_PALETTES,
  THEME_PALETTE_FIELDS,
  clonePalette,
  contrastRatio,
  parseHex,
  slugifyThemeId,
  type ColorScheme,
  type CustomThemeInput,
  type SavedCustomTheme,
  type ThemePalette,
} from "./colorTheme.ts";

export type ParsedCustomTheme = {
  theme: CustomThemeInput | null;
  errors: string[];
  warnings: string[];
};

const T3_FIELD_MAP: Partial<Record<string, keyof ThemePalette>> = {
  canvas: "canvas",
  sidebar: "navigation",
  chrome: "navigation",
  toolbar: "navigation",
  surface: "list",
  surfaceRaised: "elevated",
  surfaceOverlay: "elevated",
  messageSurface: "thread",
  text: "text",
  textMuted: "textMuted",
  mutedForeground: "textMuted",
  placeholder: "textFaint",
  iconMuted: "textFaint",
  border: "border",
  sidebarRowHover: "hover",
  accent: "selected",
  messageAction: "selected",
  focus: "presence",
  update: "notifications",
  error: "danger",
  warning: "warning",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parsePalette(
  input: unknown,
  scheme: ColorScheme,
  path: string,
  errors: string[],
  warnings: string[],
): ThemePalette {
  const out = clonePalette(DEFAULT_PALETTES[scheme]);
  if (!isObject(input)) {
    errors.push(`${path} must be an object of hex colors.`);
    return out;
  }
  const known = new Set<string>(THEME_PALETTE_FIELDS.map((field) => field.id));
  const missing: string[] = [];
  const seen = new Set<keyof ThemePalette>();
  // Explicit alias priority: a canonical z8l field beats any T3 alias, and
  // among aliases sidebar > chrome > toolbar etc. — never file order.
  const ALIAS_PRIORITY: Record<string, number> = {
    sidebar: 3, chrome: 2, toolbar: 1,
    surfaceRaised: 2, surfaceOverlay: 1,
    accent: 2, messageAction: 1,
    textMuted: 2, mutedForeground: 1,
    placeholder: 2, iconMuted: 1,
  };
  const best = new Map<keyof ThemePalette, { priority: number; key: string; value: unknown }>();
  for (const [key, value] of Object.entries(input)) {
    const mapped = known.has(key) ? (key as keyof ThemePalette) : T3_FIELD_MAP[key];
    if (!mapped) continue; // T3 themes carry extra fields; ignore them.
    const priority = known.has(key) ? 10 : (ALIAS_PRIORITY[key] ?? 1);
    const current = best.get(mapped);
    if (!current || priority > current.priority) best.set(mapped, { priority, key, value });
  }
  for (const [mapped, { key, value }] of best) {
    const parsed = typeof value === "string" ? parseHex(value) : null;
    if (!parsed) {
      errors.push(`${path}.${key} must be a hex color like #8DBE9F.`);
      continue;
    }
    out[mapped] = parsed;
    seen.add(mapped);
  }
  // T3 has no success field; derive it from the accent instead of
  // defaulting to moss green on a teal theme.
  if (!seen.has("success") && seen.has("selected")) {
    out.success = out.selected;
    seen.add("success");
  }
  for (const field of THEME_PALETTE_FIELDS) {
    if (!seen.has(field.id)) missing.push(field.id);
  }
  if (missing.length) {
    warnings.push(`${path} is missing ${missing.join(", ")}; z8l defaults fill those in.`);
  }
  return out;
}

export function themeContrastWarnings(theme: CustomThemeInput): string[] {
  const warnings: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    const p = theme[scheme];
    const check = (fg: string, bg: string, min: number, label: string) => {
      const ratio = contrastRatio(fg, bg);
      if (ratio < min) warnings.push(`${scheme}: ${label} is ${ratio.toFixed(1)}:1 (aim for ${min}:1).`);
    };
    for (const surface of ["canvas", "list", "thread", "elevated"] as const) {
      check(p.text, p[surface], 4.5, `text on ${surface}`);
      check(p.textMuted, p[surface], 4.5, `textMuted on ${surface}`);
    }
    check(p.textFaint, p.list, 3, "textFaint on list");
    check(p.presence, p.list, 3, "presence on list");
    check(p.notifications, p.navigation, 3, "notifications on navigation");
    check(p.danger, p.elevated, 4.5, "danger on elevated");
    check(p.warning, p.elevated, 3, "warning on elevated");
    check(p.success, p.elevated, 3, "success on elevated");
  }
  return warnings;
}

function decodeShareCode(raw: string): string | null {
  const match = raw.match(/(?:z8l-theme:|#theme=|\/theme#)([A-Za-z0-9_-]+)/);
  const code = match?.[1] ?? (/^[A-Za-z0-9_-]{40,}$/.test(raw.trim()) ? raw.trim() : null);
  if (!code) return null;
  try {
    const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Parse a custom theme: canonical z8l JSON, {light,dark} JSON, a T3 Code
 * theme file (fields are mapped), or a z8l share code/link.
 */
export function parseCustomThemeJson(rawInput: string): ParsedCustomTheme {
  const errors: string[] = [];
  const warnings: string[] = [];
  let raw = rawInput.trim();
  // LLMs fence JSON despite instructions; unwrap ```json fences / prose.
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) raw = fenced[1].trim();
  else if (!raw.startsWith("{") && raw.includes("{")) raw = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  if (!raw) return { theme: null, errors: ["Paste theme JSON first."], warnings };
  if (!raw.startsWith("{")) {
    const decoded = decodeShareCode(raw);
    if (!decoded) return { theme: null, errors: ["That is not theme JSON or a z8l theme share code."], warnings };
    raw = decoded;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON.";
    return { theme: null, errors: [`JSON syntax error: ${message}`], warnings };
  }
  if (!isObject(parsed)) return { theme: null, errors: ["Theme JSON must be an object."], warnings };

  if (parsed.version !== undefined && parsed.version !== 1) {
    errors.push(`Unsupported theme version ${String(parsed.version)}; expected 1.`);
  }
  const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
  if (!name) errors.push('Theme needs a "name".');
  if (name.length > 80) errors.push("Theme name must be 80 characters or fewer.");
  const idRaw = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (idRaw && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(idRaw)) {
    errors.push('"id" must be lowercase letters, numbers, and hyphens.');
  }
  const appearance = typeof parsed.appearance === "string" ? parsed.appearance : "both";
  if (!["light", "dark", "both"].includes(appearance)) {
    errors.push('"appearance" must be "light", "dark", or "both".');
  }
  const description = typeof parsed.description === "string" ? parsed.description.slice(0, 240) : "";
  const author = typeof parsed.author === "string" ? parsed.author.slice(0, 80) : "";

  let light: ThemePalette;
  let dark: ThemePalette;
  if (isObject(parsed.light) || isObject(parsed.dark)) {
    light = parsePalette(parsed.light ?? {}, "light", "light", errors, warnings);
    dark = parsePalette(parsed.dark ?? {}, "dark", "dark", errors, warnings);
    if (!isObject(parsed.light)) warnings.push("No light palette; z8l light defaults fill it in.");
    if (!isObject(parsed.dark)) warnings.push("No dark palette; z8l dark defaults fill it in.");
  } else if (isObject(parsed.colors)) {
    const variants = isObject(parsed.variants) ? parsed.variants : {};
    if (appearance === "light") {
      light = parsePalette(parsed.colors, "light", "colors", errors, warnings);
      dark = parsePalette(variants.dark ?? {}, "dark", "variants.dark", errors, warnings);
      if (!isObject(variants.dark)) warnings.push("No dark variant; z8l dark defaults fill it in.");
    } else {
      dark = parsePalette(parsed.colors, "dark", "colors", errors, warnings);
      light = parsePalette(variants.light ?? {}, "light", "variants.light", errors, warnings);
      if (!isObject(variants.light)) warnings.push("No light variant; z8l light defaults fill it in.");
    }
  } else {
    errors.push('Theme needs "colors" (with optional "variants") or "light" and "dark" palettes.');
    light = clonePalette(DEFAULT_PALETTES.light);
    dark = clonePalette(DEFAULT_PALETTES.dark);
  }

  if (errors.length) return { theme: null, errors, warnings };
  const theme: CustomThemeInput = {
    id: idRaw || slugifyThemeId(name),
    name,
    description,
    author,
    light,
    dark,
  };
  warnings.push(...themeContrastWarnings(theme));
  return { theme, errors, warnings };
}

export function formatCustomThemeJson(theme: CustomThemeInput | SavedCustomTheme): string {
  return JSON.stringify(
    {
      version: 1,
      id: theme.id ?? slugifyThemeId(theme.name),
      name: theme.name,
      ...(theme.description ? { description: theme.description } : {}),
      ...(theme.author ? { author: theme.author } : {}),
      appearance: "both",
      colors: theme.dark,
      variants: { light: theme.light },
    },
    null,
    2,
  );
}

/** Pre-named download filename for sharing a theme as a JSON file. */
export function themeDownloadFilename(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  return `${clean || "z8l-theme"}.json`;
}

export function themeShareCode(theme: CustomThemeInput | SavedCustomTheme): string {
  const json = JSON.stringify(JSON.parse(formatCustomThemeJson(theme)));
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const code = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `https://z8l.email/theme#${code}`;
}

export function exampleCustomTheme(): CustomThemeInput {
  return {
    id: "my-theme",
    name: "My theme",
    description: "A calm custom theme for z8l.",
    author: "",
    light: clonePalette(DEFAULT_PALETTES.light),
    dark: clonePalette(DEFAULT_PALETTES.dark),
  };
}

/** Prompt the user can paste into any LLM to get a paste-back theme JSON. */
export function llmThemePrompt(current?: CustomThemeInput | SavedCustomTheme): string {
  const fields = THEME_PALETTE_FIELDS.map((field) => `- ${field.id}: ${field.detail}`).join("\n");
  const example = formatCustomThemeJson(current ?? exampleCustomTheme());
  return `Design a custom color theme for z8l, a desktop email client. Reply with ONLY one JSON object (no markdown fences, no explanation) in exactly this shape:

{
  "version": 1,
  "id": "kebab-case-id",
  "name": "Theme name",
  "description": "One short sentence describing the mood.",
  "author": "",
  "appearance": "both",
  "colors": { ...dark palette... },
  "variants": { "light": { ...light palette... } }
}

Each palette (dark in "colors", light in "variants.light") must contain ALL of these fields, each a 6-digit hex color like "#8DBE9F":
${fields}

Design rules:
- Design BOTH palettes as one theme: same hue family and mood, surfaces inverted for light mode.
- Dark mode must not be pure black; keep canvas/navigation/list/thread as distinguishable steps (roughly 3-6% lightness apart) so wells read as layers, not one void.
- Light mode: canvas slightly tinted, list/thread near-white, elevated pure or near white.
- Contrast (WCAG): text and textMuted at least 4.5:1 on canvas, list, thread, and elevated in BOTH modes. textFaint, presence, notifications, warning, and success at least 3:1 on the surfaces they sit on. danger at least 4.5:1 on elevated.
- selected is the accent: selected rows, focus, links, and the primary button fill. Pick a saturated-enough color that works as a button; z8l auto-corrects its label contrast. Avoid pale pastels for selected in light mode and near-black/near-white unless the theme is intentionally monochrome.
- presence (unread dots) should be the most vivid color in the theme. notifications can be quieter or a contrasting alert hue.
- border should be subtle: a surface color shifted slightly toward text, never a strong outline. hover sits one step from list/thread toward text.
- Keep danger red-family, warning amber-family, success green-family, tuned to the theme's temperature.
- Give it a short evocative name and a matching kebab-case id.

Here is a complete valid example to copy the structure from (change every color):
${example}`;
}
