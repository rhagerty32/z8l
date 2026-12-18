/** Clipboard paste for the composer. Formatting stays unless the paste is ⌘⇧V / Ctrl⇧V. */

const KEEP_TAGS = new Set([
  "p",
  "br",
  "div",
  "span",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "strike",
  "del",
  "a",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "img",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "hr",
  "sub",
  "sup",
]);

const KEEP_STYLE = new Set([
  "color",
  "background-color",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-align",
]);

export function isPlainPaste(event: {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  clipboardData?: DataTransfer | null;
}): boolean {
  return Boolean(event.shiftKey && (event.metaKey || event.ctrlKey));
}

export function clipboardOffersFile(data: { types?: ArrayLike<string>; files?: ArrayLike<unknown> }): boolean {
  if (data.files && data.files.length > 0) return true;
  const types = data.types ? Array.from(data.types) : [];
  return types.includes("Files") || types.some((type) => type.startsWith("image/"));
}

export function filesFromClipboard(data: {
  files?: ArrayLike<File>;
  items?: ArrayLike<{ kind: string; getAsFile: () => File | null }>;
}): File[] {
  const listed = data.files ? Array.from(data.files) : [];
  if (listed.length) return listed;
  const out: File[] = [];
  if (!data.items) return out;
  for (const item of Array.from(data.items)) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) out.push(file);
  }
  return out;
}

export function plainToHtml(text: string): string {
  return escapeHtml(text).replace(/\r\n|\r|\n/g, "<br>");
}

export function pastedImageTag(src: string, alt: string): string {
  const img = document.createElement("img");
  img.setAttribute("src", src);
  img.setAttribute("alt", alt);
  img.setAttribute("data-z8l-fit", "");
  return img.outerHTML;
}

export function sanitizePastedHtml(html: string): string {
  if (typeof DOMParser === "undefined") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out = document.createElement("div");
  for (const child of [...doc.body.childNodes]) appendClean(child, out);
  return out.innerHTML;
}

function appendClean(node: Node, parent: HTMLElement) {
  if (node.nodeType === Node.TEXT_NODE) {
    parent.appendChild(document.createTextNode(node.textContent ?? ""));
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  const tag = node.tagName.toLowerCase();
  if (tag === "script" || tag === "style" || tag === "meta" || tag === "link" || tag === "iframe") return;
  if (!KEEP_TAGS.has(tag)) {
    for (const child of [...node.childNodes]) appendClean(child, parent);
    return;
  }
  const el = document.createElement(tag);
  if (tag === "a") {
    const href = node.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) el.setAttribute("href", href);
  }
  if (tag === "img") {
    const src = node.getAttribute("src") ?? "";
    if (!/^(https?:|data:image\/)/i.test(src)) return;
    el.setAttribute("src", src);
    el.setAttribute("alt", node.getAttribute("alt") ?? "");
    const width = pixelAttr(node.getAttribute("width")) ?? pixelAttr(styleDecl(node, "width"));
    const height = pixelAttr(node.getAttribute("height")) ?? pixelAttr(styleDecl(node, "height"));
    if (width) el.setAttribute("width", String(width));
    if (height) el.setAttribute("height", String(height));
    if (!width) el.setAttribute("data-z8l-fit", "");
  }
  const style = keptStyle(node.getAttribute("style"));
  if (style) el.setAttribute("style", style);
  parent.appendChild(el);
  if (tag === "img" || tag === "br" || tag === "hr") return;
  for (const child of [...node.childNodes]) appendClean(child, el);
}

function styleDecl(node: HTMLElement, key: string): string | null {
  const style = node.getAttribute("style");
  if (!style) return null;
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    if (part.slice(0, colon).trim().toLowerCase() !== key) continue;
    return part.slice(colon + 1).trim();
  }
  return null;
}

function pixelAttr(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)(px)?$/.exec(value.trim());
  if (!match) return null;
  const n = Math.round(Number(match[1]));
  if (!Number.isFinite(n) || n < 1 || n > 8000) return null;
  return n;
}

function keptStyle(style: string | null): string {
  if (!style) return "";
  const keep: string[] = [];
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (!KEEP_STYLE.has(key) || !value || value.length > 80) continue;
    if (/url\(|expression|javascript|@import/i.test(value)) continue;
    keep.push(`${key}: ${value}`);
  }
  return keep.join("; ");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
