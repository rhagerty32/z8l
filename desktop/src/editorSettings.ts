import { BoundedCache } from "./boundedCache.ts";

export type HeadingTag = "p" | "h1" | "h2" | "h3" | "h4";

export type EditorSettings = {
  showBold: boolean;
  showUnderline: boolean;
  showItalic: boolean;
  showStrikethrough: boolean;
  showSize: boolean;
  defaultSize: HeadingTag;
};

export const HEADING_OPTIONS: { id: HeadingTag; label: string }[] = [
  { id: "p", label: "Paragraph" },
  { id: "h1", label: "Heading 1" },
  { id: "h2", label: "Heading 2" },
  { id: "h3", label: "Heading 3" },
  { id: "h4", label: "Heading 4" },
];

const STORAGE_KEY = "z8l-editor-settings";
const listeners = new Set<() => void>();

const DEFAULTS: EditorSettings = {
  showBold: true,
  showUnderline: true,
  showItalic: true,
  showStrikethrough: true,
  showSize: true,
  defaultSize: "p",
};

let settings: EditorSettings = loadSettings();

function loadSettings(): EditorSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<EditorSettings>;
    return {
      showBold: parsed.showBold ?? DEFAULTS.showBold,
      showUnderline: parsed.showUnderline ?? DEFAULTS.showUnderline,
      showItalic: parsed.showItalic ?? DEFAULTS.showItalic,
      showStrikethrough: parsed.showStrikethrough ?? DEFAULTS.showStrikethrough,
      showSize: parsed.showSize ?? DEFAULTS.showSize,
      defaultSize: normalizeHeadingTag(parsed.defaultSize),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function isHeadingTag(value: unknown): value is HeadingTag {
  return value === "p" || value === "h1" || value === "h2" || value === "h3" || value === "h4";
}

function normalizeHeadingTag(value: unknown): HeadingTag {
  if (value === "h5" || value === "h6") return "h4";
  return isHeadingTag(value) ? value : DEFAULTS.defaultSize;
}

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeEditorSettings(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getEditorSettings() {
  return settings;
}

export function setEditorSettings(patch: Partial<EditorSettings>) {
  settings = { ...settings, ...patch };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  emit();
}

const plainTextCache = new BoundedCache<string, string>(64);

/** Text, or an image pasted into the draft. An image-only body is still a body. */
export function editorHasContent(html: string): boolean {
  if (editorPlainText(html).length > 0) return true;
  return /<img\b/i.test(html);
}

export function editorPlainText(html: string) {
  // The reply editor asks for the same text several times per render, so the last few answers are kept.
  const cached = html.length <= 20_000 ? plainTextCache.get(html) : undefined;
  if (cached !== undefined) return cached;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const text = (doc.body.textContent ?? "").replace(/\u00a0/g, " ").trim();
  if (html.length <= 20_000) plainTextCache.set(html, text);
  return text;
}
