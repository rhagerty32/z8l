import { BoundedCache } from "./boundedCache.ts";
import { editorPlainText } from "./editorSettings.ts";
import { isRichLayoutEmail, type RichLayoutHints } from "./emailLayout.ts";
import { peelEmail, peelHtmlSignature, type PeelHints } from "./emailPeel.ts";
import type { Message } from "./types";

export { isRichLayoutEmail, type RichLayoutHints };
export type { PeelHints };

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DIV",
  "FIGURE",
  "FIGCAPTION",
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
  "UL",
]);

const KEEP_TAGS = new Set([
  "A",
  "B",
  "BLOCKQUOTE",
  "BR",
  "CODE",
  "DEL",
  "DIV",
  "EM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HR",
  "I",
  "IMG",
  "LI",
  "OL",
  "P",
  "PRE",
  "S",
  "SPAN",
  "STRIKE",
  "STRONG",
  "U",
  "UL",
]);

const VOID_KEEP = new Set(["BR", "HR", "IMG"]);

const DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "FORM",
  "INPUT",
  "BUTTON",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "LINK",
  "META",
  "BASE",
  "SVG",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "SOURCE",
  "TEMPLATE",
  "HEAD",
  "TITLE",
]);

/** Tags that must not run or navigate inside a full-HTML mail viewer. */
const RAW_DROP_TAGS = new Set([
  "SCRIPT",
  "NOSCRIPT",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "FORM",
  "INPUT",
  "BUTTON",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "SVG",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "SOURCE",
  "TEMPLATE",
  "FRAME",
  "FRAMESET",
]);

export function looksLikeHtml(value: string): boolean {
  return /<[a-z][\s\S]*>/i.test(value);
}

/** Designed newsletters stay cards. Named people / Outlook replies stay chat bubbles. */
export function messageUsesRichPreview(message: Message, subject?: string): boolean {
  const html = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  if (!html) return false;
  return isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from });
}

/** Strip Gmail/Outlook layout so a message can sit in a chat bubble. */
export function emailHtmlForBubble(html: string, hints?: PeelHints): string {
  const peeled = peelEmail(html, hints);
  const source = peeled.visibleHtml.trim() || html;
  const doc = new DOMParser().parseFromString(source, "text/html");
  dropTags(doc, DROP_TAGS);
  dropQuotedSubtrees(doc);
  dropBannersAndNotices(doc);
  flattenTables(doc);
  dropDecorativeImages(doc.body);
  const out = doc.createElement("div");
  copySafe(doc.body, out, doc);
  pruneEmpty(out);
  collapseBlankRuns(out);
  trimTrailingBlanks(out);
  return out.innerHTML.trim();
}

export type MessageBodyHints = {
  hideSignature?: boolean;
  senderName?: string;
  knownSignature?: string;
};

type BodySource = { id: string; body: string; htmlBody?: string; from: string };

type MessageBodyEntry = { source: string; hintsKey: string; html: string; plain: string };

const messageBodyCache = new BoundedCache<string, MessageBodyEntry>(600);

export const messageBodyCacheStats = messageBodyCache;

function messageBodyEntry(message: BodySource, hints: MessageBodyHints): MessageBodyEntry {
  const rawHtml = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  const source = rawHtml || message.body;
  const hintsKey = `${hints.hideSignature ? 1 : 0}\u0001${hints.senderName ?? ""}\u0001${hints.knownSignature ?? ""}\u0001${message.from}\u0001${rawHtml ? "h" : "t"}`;
  return messageBodyCache.memo(
    message.id,
    (cached) => cached.source === source && cached.hintsKey === hintsKey,
    () => {
      const peelHints = {
        senderName: hints.senderName,
        senderEmail: message.from,
        knownSignature: hints.knownSignature,
        peelSignature: hints.hideSignature,
      };
      if (rawHtml) {
        const input = hints.hideSignature ? peelHtmlSignature(rawHtml).visible : rawHtml;
        const html = emailHtmlForBubble(input, peelHints);
        if (html) return { source, hintsKey, html, plain: "" };
      }
      const plain = peelEmail(looksLikeHtml(message.body) ? editorPlainText(message.body) : message.body, peelHints).visibleText.trim();
      return { source, hintsKey, html: "", plain };
    },
  );
}

/** Sanitized bubble HTML for a message, remembered by message id until its body or the hints change. "" when there is none. */
export function messageBubbleHtml(message: BodySource, hints: MessageBodyHints = {}): string {
  return messageBodyEntry(message, hints).html;
}

/** Visible plain text for a message with no usable HTML, remembered the same way. */
export function messageBubblePlain(message: BodySource, hints: MessageBodyHints = {}): string {
  return messageBodyEntry(message, hints).plain;
}

const RAW_QUOTE_SELECTOR = ".gmail_quote_container, .gmail_quote, .yahoo_quoted, blockquote[type='cite']";

/**
 * Full document for View Raw — tables, styles, images, branded layout.
 * Scripts and active content are removed; links open in a new context.
 * `gmailQuotes` collapses quoted history behind Gmail’s “…” control. The
 * signature after the quote stays visible. The host page toggles it; this
 * document cannot run mail scripts.
 */
export function emailHtmlForRawDocument(html: string, options?: { gmailQuotes?: boolean }): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  dropTags(doc, RAW_DROP_TAGS);
  sanitizeRawTree(doc.documentElement);
  if (options?.gmailQuotes) installGmailQuoteToggles(doc);
  const head = doc.head ?? doc.createElement("head");
  if (!doc.head) doc.documentElement.prepend(head);
  if (!doc.querySelector("meta[charset], meta[http-equiv='content-type' i]")) {
    const charset = doc.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    head.prepend(charset);
  }
  if (!doc.querySelector("meta[name='viewport']")) {
    const viewport = doc.createElement("meta");
    viewport.setAttribute("name", "viewport");
    viewport.setAttribute("content", "width=device-width, initial-scale=1");
    head.prepend(viewport);
  }
  const reset = doc.createElement("style");
  reset.textContent = options?.gmailQuotes ? RAW_SHEET_CSS : RAW_INLINE_CSS;
  head.prepend(reset);
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

const RAW_INLINE_CSS =
  "html,body{margin:0;background:#fff;color-scheme:light;}a:focus,a:focus-visible{outline:2px solid #3d6f9c;outline-offset:2px;border-radius:2px;}";

const RAW_SHEET_CSS = `${RAW_INLINE_CSS}
body{padding:18px 22px 22px;box-sizing:border-box;}
.z8l-thread-msg{margin:0;padding:2px 0 16px;}
.z8l-thread-msg + .z8l-thread-msg{margin-top:8px;padding-top:18px;border-top:1px solid #ececec;}
.z8l-thread-kicker{margin:0 0 12px;font:600 12px/1.4 ui-sans-serif,system-ui,sans-serif;color:#6b7280;}
.z8l-quote-collapsed{display:none !important;}
.z8l-quote-toggle{
  display:inline-flex;align-items:center;justify-content:center;gap:3px;
  box-sizing:border-box;width:26px;height:16px;margin:10px 0 12px;padding:0;
  border:1px solid #dadce0;border-radius:5px;background:#fff;cursor:pointer;vertical-align:middle;
}
.z8l-quote-toggle span{width:3px;height:3px;border-radius:50%;background:#5f6368;display:block;}
.z8l-quote-toggle:hover{background:#f1f3f4;}
.z8l-quote-toggle:focus,.z8l-quote-toggle:focus-visible{outline:2px solid #3d6f9c;outline-offset:2px;}
blockquote.gmail_quote{margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex;}`;

/** Outermost quoted block only, so a nested quote stays inside the one toggle. */
function installGmailQuoteToggles(doc: Document) {
  const quotes = [...doc.querySelectorAll(RAW_QUOTE_SELECTOR)].filter(
    (el) => !el.parentElement?.closest(RAW_QUOTE_SELECTOR),
  );
  for (const quote of quotes) {
    if (quote.previousElementSibling?.hasAttribute("data-z8l-quote-toggle")) continue;
    quote.classList.add("z8l-quote-collapsed");
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "z8l-quote-toggle";
    button.setAttribute("data-z8l-quote-toggle", "");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "Show trimmed content");
    for (let i = 0; i < 3; i++) button.appendChild(doc.createElement("span"));
    quote.parentElement?.insertBefore(button, quote);
  }
}

function dropTags(doc: Document, tags: Set<string>) {
  for (const tag of tags) {
    for (const node of [...doc.querySelectorAll(tag.toLowerCase())]) node.remove();
  }
}

function dropQuotedSubtrees(doc: Document) {
  const selectors = [
    "#divRplyFwdMsg",
    "#appendonsend",
    ".gmail_quote",
    ".gmail_quote_container",
    ".yahoo_quoted",
    "blockquote.gmail_quote",
    "blockquote[type='cite']",
  ];
  for (const selector of selectors) {
    for (const el of [...doc.querySelectorAll(selector)]) {
      let node: ChildNode | null = el;
      while (node) {
        const next: ChildNode | null = node.nextSibling;
        node.parentNode?.removeChild(node);
        node = next;
      }
    }
  }
}

function dropBannersAndNotices(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const el of [...root.querySelectorAll("p, div, td, th, table, span")]) {
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 900) continue;
    if (isCautionBanner(text) || isLegalNotice(text)) el.remove();
  }
}

function isCautionBanner(text: string): boolean {
  return /^(CAUTION:\s*)?This e-?mail originated from outside/i.test(text);
}

function isLegalNotice(text: string): boolean {
  if (!/^(NOTICE|CONFIDENTIALITY NOTICE|DISCLAIMER)\s*:/i.test(text)) return false;
  return /confidential|privileged|privacy act|intended (only )?for/i.test(text);
}

function flattenTables(doc: Document) {
  const tables = [...doc.querySelectorAll("table")].reverse();
  for (const table of tables) {
    const frag = doc.createDocumentFragment();
    for (const row of Array.from(table.rows)) {
      const block = doc.createElement("div");
      const cells = Array.from(row.cells);
      cells.forEach((cell, i) => {
        while (cell.firstChild) block.appendChild(cell.firstChild);
        if (i < cells.length - 1) block.appendChild(doc.createTextNode(" "));
      });
      frag.appendChild(block);
    }
    table.replaceWith(frag);
  }
}

function copySafe(from: Node, into: Element, sourceDoc: Document) {
  const doc = into.ownerDocument;
  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === Node.COMMENT_NODE) continue;
    if (child.nodeType === Node.TEXT_NODE) {
      into.appendChild(doc.createTextNode(child.textContent ?? ""));
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName;
    if (DROP_TAGS.has(tag)) continue;
    if (tag === "IMG") {
      const img = safeImage(doc, sourceDoc, child);
      if (img) into.appendChild(img);
      continue;
    }
    if (!KEEP_TAGS.has(tag)) {
      copySafe(child, into, sourceDoc);
      if (BLOCK_TAGS.has(tag) && into.lastChild && into.lastChild.nodeName !== "BR") {
        into.appendChild(doc.createElement("br"));
      }
      continue;
    }
    const next = doc.createElement(tag.toLowerCase());
    if (tag === "A") {
      const href = safeHref(child.getAttribute("href"));
      if (href) next.setAttribute("href", href);
      next.setAttribute("target", "_blank");
      next.setAttribute("rel", "noreferrer noopener");
    }
    copySafe(child, next, sourceDoc);
    into.appendChild(next);
  }
}

function safeImage(doc: Document, sourceDoc: Document, source: HTMLElement): HTMLImageElement | null {
  const raw = (source.getAttribute("src") ?? "").trim();
  const src = resolveImageSrc(sourceDoc, raw);
  if (!isSafeImageSrc(src)) return null;
  if (isSpacerImage(source, src)) return null;
  const img = doc.createElement("img");
  img.setAttribute("src", src);
  img.setAttribute("referrerpolicy", "no-referrer");
  if (!isEmbeddedPhoto(src)) img.className = "mail-remote";
  const alt = (source.getAttribute("alt") ?? "").trim();
  if (alt) img.setAttribute("alt", alt);
  return img;
}

function resolveImageSrc(doc: Document, src: string): string {
  if (!src) return src;
  if (src.startsWith("//")) {
    try {
      return new URL(`https:${src}`).href;
    } catch {
      return src;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return src;
  const base = doc.querySelector("base")?.getAttribute("href")?.trim();
  if (!base) return src;
  try {
    return new URL(src, base).href;
  } catch {
    return src;
  }
}

export function isSafeImageSrc(src: string): boolean {
  const lower = src.toLowerCase();
  if (!src) return false;
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:")) return false;
  if (lower.startsWith("cid:")) return true;
  if (lower.startsWith("blob:") || lower.startsWith("z8l-blob:")) return true;
  if (lower.startsWith("data:image/") && !lower.startsWith("data:image/svg")) return true;
  try {
    const url = new URL(src);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function isSpacerImage(el: HTMLElement, src: string): boolean {
  const width = parseDim(el.getAttribute("width")) ?? parseDim(styleValue(el, "width"));
  const height = parseDim(el.getAttribute("height")) ?? parseDim(styleValue(el, "height"));
  if (width !== null && height !== null && width <= 2 && height <= 2) return true;
  return /spacer|pixel|blank|transparent|tracking/i.test(src);
}

const CHROME_IMAGE = /\b(logo|icon|banner|header|footer|badge|sprite|wordmark|lockup|hero)\b/i;

function isEmbeddedPhoto(src: string): boolean {
  const lower = src.trim().toLowerCase();
  return (
    lower.startsWith("cid:") ||
    lower.startsWith("data:image/") ||
    lower.startsWith("blob:") ||
    lower.startsWith("z8l-blob:")
  );
}

/** The link exists to track a click on the picture. People don't send photos this way. */
function imageOnlyLink(img: HTMLImageElement): HTMLElement | null {
  const link = img.closest("a");
  if (!link || link.tagName !== "A") return null;
  const text = (link.textContent ?? "").replace(/\s+/g, " ").trim();
  const alt = (img.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
  if (!text || text === alt) return link;
  return null;
}

function isChromeImage(img: HTMLImageElement): boolean {
  const alt = img.getAttribute("alt") ?? "";
  const src = img.getAttribute("src") ?? "";
  if (CHROME_IMAGE.test(`${alt} ${src}`)) return true;
  const width = parseDim(img.getAttribute("width")) ?? parseDim(styleValue(img, "width"));
  const height = parseDim(img.getAttribute("height")) ?? parseDim(styleValue(img, "height"));
  if (width === null || height === null) return false;
  if (Math.max(width, height) <= 48) return true;
  if (height <= 96 && width >= 160) return true;
  if (width >= 480 && height <= 220) return true;
  return false;
}

function imageKey(src: string): string {
  return src.trim().split("?")[0].toLowerCase();
}

/**
 * Marketing mail repeats logos, hero art, and a mobile copy of the same file.
 * Embedded photos (cid / pasted) stay. A couple of ordinary pictures stay too.
 */
function dropDecorativeImages(root: HTMLElement) {
  const images = [...root.querySelectorAll("img")];
  const remote = images.filter((img) => !isEmbeddedPhoto(img.getAttribute("src") ?? ""));
  const linked = remote.filter((img) => imageOnlyLink(img));
  const keys = remote.map((img) => imageKey(img.getAttribute("src") ?? "")).filter(Boolean);
  const duplicated = keys.length !== new Set(keys).size;
  const poster = linked.length >= 3 && (duplicated || remote.some((img) => isChromeImage(img)));
  const seen = new Set<string>();

  for (const img of images) {
    const src = (img.getAttribute("src") ?? "").trim();
    const key = imageKey(src);
    if (key && seen.has(key)) {
      removeImageNode(img);
      continue;
    }
    if (key) seen.add(key);
    if (isEmbeddedPhoto(src)) continue;
    if (isChromeImage(img)) {
      removeImageNode(img);
      continue;
    }
    if (poster && imageOnlyLink(img)) removeImageNode(img);
  }
}

function removeImageNode(img: HTMLImageElement) {
  const link = imageOnlyLink(img);
  if (link && link.querySelectorAll("img").length === 1) {
    link.remove();
    return;
  }
  img.remove();
}

function parseDim(value: string | null): number | null {
  if (!value) return null;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function styleValue(el: HTMLElement, prop: string): string | null {
  const style = el.getAttribute("style");
  if (!style) return null;
  const match = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i"));
  return match?.[1]?.trim() ?? null;
}

function safeHref(raw: string | null): string | null {
  if (!raw) return null;
  const href = raw.trim();
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return href;
  } catch {
    return null;
  }
  return null;
}

function sanitizeRawTree(root: Element) {
  for (const el of [...root.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc" || name === "formaction" || name === "xlink:href") {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "href" || name === "src" || name === "background" || name === "poster" || name === "action") {
        const allowMailto = name === "href";
        const safe = sanitizeRawUrl(attr.value, allowMailto);
        if (safe) el.setAttribute(attr.name, safe);
        else el.removeAttribute(attr.name);
        continue;
      }
      if (name === "srcset") {
        const safe = sanitizeSrcset(attr.value);
        if (safe) el.setAttribute("srcset", safe);
        else el.removeAttribute("srcset");
        continue;
      }
      if (name === "style") {
        const safe = sanitizeStyleAttr(attr.value);
        if (safe) el.setAttribute("style", safe);
        else el.removeAttribute("style");
      }
    }
    if (el.tagName === "A" || el.tagName === "AREA") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noreferrer noopener");
    }
    if (el.tagName === "IMG") {
      el.setAttribute("referrerpolicy", "no-referrer");
      const src = el.getAttribute("src");
      if (src && !isSafeImageSrc(src) && !isRelativeUrl(src)) el.removeAttribute("src");
    }
    if (el.tagName === "BASE") {
      const href = sanitizeRawUrl(el.getAttribute("href") ?? "", false);
      if (href) el.setAttribute("href", href);
      else el.remove();
    }
    if (el.tagName === "META") {
      const httpEquiv = (el.getAttribute("http-equiv") ?? "").toLowerCase();
      if (httpEquiv && httpEquiv !== "content-type") el.remove();
    }
    if (el.tagName === "LINK") {
      const rel = (el.getAttribute("rel") ?? "").toLowerCase();
      const href = sanitizeRawUrl(el.getAttribute("href") ?? "", false);
      if (rel !== "stylesheet" || !href) el.remove();
    }
  }
}

function sanitizeRawUrl(raw: string, allowMailto: boolean): string | null {
  const value = raw.trim();
  if (!value) return null;
  const lower = value.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:")) return null;
  if (lower.startsWith("data:text/html")) return null;
  if (lower.startsWith("cid:") || lower.startsWith("blob:") || lower.startsWith("z8l-blob:")) return value;
  if (lower.startsWith("data:image/") && !lower.startsWith("data:image/svg")) return value;
  if (value.startsWith("//")) {
    try {
      const url = new URL(`https:${value}`);
      return url.protocol === "https:" ? url.href : null;
    } catch {
      return null;
    }
  }
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return value;
    if (allowMailto && url.protocol === "mailto:") return value;
  } catch {
    if (isRelativeUrl(value)) return value;
  }
  return null;
}

function isRelativeUrl(value: string): boolean {
  return Boolean(value) && !/^[a-z][a-z0-9+.-]*:/i.test(value);
}

function sanitizeSrcset(value: string): string | null {
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [url, ...rest] = part.split(/\s+/);
      if (!url) return null;
      const safe = sanitizeRawUrl(url, false);
      if (!safe) return null;
      return [safe, ...rest].join(" ");
    })
    .filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(", ") : null;
}

function sanitizeStyleAttr(value: string): string {
  return value
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\s*\/\s*html)[^)]*\)/gi, "none")
    .replace(/-moz-binding\s*:[^;]*/gi, "");
}

function pruneEmpty(root: Element) {
  const visit = (el: Element) => {
    for (const child of [...el.children]) visit(child);
    if (VOID_KEEP.has(el.tagName) || el === root) return;
    if (el.querySelector("img, hr")) return;
    const text = (el.textContent ?? "").replace(/\u00a0/g, " ").trim();
    if (text) return;
    const brs = el.querySelectorAll("br").length;
    if (brs === 0) el.remove();
  };
  visit(root);
}

function collapseBlankRuns(root: Element) {
  let blank = 0;
  for (const child of [...root.childNodes]) {
    if (isBlankNode(child)) {
      blank += 1;
      if (blank > 2) child.parentNode?.removeChild(child);
      continue;
    }
    blank = 0;
  }
}

/** Drop signature spacers and contenteditable leftover `<br>`s at the end of a bubble. */
function trimTrailingBlanks(root: Element) {
  stripTrailingBreaks(root);
}

function stripTrailingBreaks(el: Element) {
  if (el.tagName === "PRE") return;
  while (el.lastChild) {
    const last = el.lastChild;
    if (last.nodeType === Node.TEXT_NODE) {
      const text = last.textContent ?? "";
      const trimmed = text.replace(/[\s\u00a0]+$/g, "");
      if (!trimmed) {
        el.removeChild(last);
        continue;
      }
      if (trimmed !== text) last.textContent = trimmed;
      break;
    }
    if (last instanceof HTMLBRElement) {
      el.removeChild(last);
      continue;
    }
    if (last instanceof HTMLElement) {
      stripTrailingBreaks(last);
      if (isBlankNode(last)) {
        el.removeChild(last);
        continue;
      }
    }
    break;
  }
}

function isBlankNode(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replace(/\u00a0/g, " ").trim() === "";
  }
  if (!(node instanceof HTMLElement)) return false;
  if (node.tagName === "BR") return true;
  if (node.tagName === "IMG" || node.tagName === "HR") return false;
  if (node.querySelector("img, hr")) return false;
  const text = (node.textContent ?? "").replace(/\u00a0/g, " ").trim();
  return !text;
}
