import { BoundedCache } from "./boundedCache.ts";
import { settleMentionLinks } from "./mentions.ts";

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

export function reloadEditorSettings(): void {
  settings = loadSettings();
  emit();
}

export function setEditorSettings(patch: Partial<EditorSettings>) {
  settings = { ...settings, ...patch };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  emit();
}

const plainTextCache = new BoundedCache<string, string>(64);

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DIV",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TR",
  "UL",
]);

/** Text, or an image pasted into the draft. An image-only body is still a body. */
export function editorHasContent(html: string): boolean {
  if (editorPlainText(html).length > 0) return true;
  return /<img\b/i.test(html);
}

/** A blank draft can show the reply suggestion. A list or heading is already a draft. */
export function replySuggestionFits(html: string): boolean {
  if (editorHasContent(html)) return false;
  return !/<(?:ol|ul|blockquote|pre|h[1-6])\b/i.test(html);
}

/** A send needs writing or at least one file. Either one is enough. */
export function editorCanSend(html: string, attachmentCount = 0): boolean {
  return editorHasContent(html) || attachmentCount > 0;
}

/**
 * The composer shows newline characters because its text wraps with pre-wrap.
 * A sent message does not, so those characters vanish and a blank line disappears.
 * Turn each one into a `<br>` while leaving code blocks alone.
 */
export function preserveEditorBreaks(html: string): string {
  if (!html || !/[\n\r]/.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const skip = new Set(["PRE", "CODE", "TEXTAREA", "SCRIPT", "STYLE"]);
  const walk = (el: Node) => {
    if (el instanceof HTMLElement && skip.has(el.tagName)) return;
    for (const child of [...el.childNodes]) {
      if (child.nodeType !== Node.TEXT_NODE) {
        walk(child);
        continue;
      }
      const text = (child.textContent ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      if (!text.includes("\n")) continue;
      const parts = text.split("\n");
      const frag = doc.createDocumentFragment();
      parts.forEach((part, index) => {
        if (part) frag.appendChild(doc.createTextNode(part));
        if (index < parts.length - 1) frag.appendChild(doc.createElement("br"));
      });
      child.replaceWith(frag);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

/**
 * HTML Gmail will show the way the composer shows it.
 * A newline in the editor is a real break. In email HTML it is only a space.
 * Paragraphs become divs, the shape Gmail's composer uses for each line.
 */
export function emailHtmlFromEditor(html: string): string {
  const source = preserveEditorBreaks(html).trim();
  if (!source) return "";
  const doc = new DOMParser().parseFromString(source, "text/html");
  for (const paragraph of [...doc.body.querySelectorAll("p")]) {
    const div = doc.createElement("div");
    while (paragraph.firstChild) div.appendChild(paragraph.firstChild);
    const text = (div.textContent ?? "").replace(/\u00a0/g, " ").trim();
    if (!text && !div.querySelector("br")) div.appendChild(doc.createElement("br"));
    paragraph.replaceWith(div);
  }
  settleMentionLinks(doc.body);
  const inner = doc.body.innerHTML.trim();
  if (!inner) return "";
  return `<div dir="ltr">${inner}</div>`;
}

export function editorPlainText(html: string) {
  // The reply editor asks for the same text several times per render, so the last few answers are kept.
  const cached = html.length <= 20_000 ? plainTextCache.get(html) : undefined;
  if (cached !== undefined) return cached;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const text = plainFrom(doc.body).replace(/\u00a0/g, " ").trim();
  if (html.length <= 20_000) plainTextCache.set(html, text);
  return text;
}

/** Line breaks from `<br>`, paragraphs, and newline characters. `textContent` drops the first two. */
function plainFrom(node: Node): string {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out += child.textContent ?? "";
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "BR") {
      out += "\n";
      continue;
    }
    if (!BLOCK_TAGS.has(child.tagName)) {
      out += plainFrom(child);
      continue;
    }
    const inner = plainFrom(child);
    if (out && !out.endsWith("\n")) out += "\n";
    out += inner;
    const meaningful = (child.textContent ?? "").replace(/\u00a0/g, " ").trim().length > 0;
    if (!out.endsWith("\n")) out += "\n";
    else if (meaningful && endsWithBreak(child)) out += "\n";
  }
  return out;
}

function endsWithBreak(el: HTMLElement): boolean {
  for (let i = el.childNodes.length - 1; i >= 0; i--) {
    const child = el.childNodes[i];
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? "";
      if (!text) continue;
      return text.endsWith("\n");
    }
    if (child instanceof HTMLElement && child.tagName === "BR") return true;
    return false;
  }
  return false;
}
