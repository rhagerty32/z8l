import { BoundedCache } from "./boundedCache.ts";
import { remoteImagesAllowed } from "./remoteImages.ts";
import { editorPlainText } from "./editorSettings.ts";
import { isMentionLink, mentionAddress, MENTION_CLASS } from "./mentions.ts";
import { isRichLayoutEmail, type RichLayoutHints } from "./emailLayout.ts";
import { htmlToText, peelDisplayChrome, peelEmail, peelPlainSignature, type PeelHints } from "./emailPeel.ts";
import { signatureScore } from "../electron/signatureParse.ts";
import type { Message } from "./types.ts";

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
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "U",
  "UL",
]);

const TABLE_STRUCTURE = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH"]);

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

/**
 * Designed posters stay cards. A mail that peels to a data table sits in a
 * normal bubble. Transactional templates (login notices, receipts) keep the
 * card even when the only image was a header logo the bubble would drop.
 * An unsubscribe footer is not a reason to flatten a designed letter.
 */
export function messageUsesRichPreview(message: Message, subject?: string): boolean {
  const html =
    message.rawHtmlBody?.trim() || message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  if (!html) return false;
  const hints = { subject, plainBody: message.body, from: message.from };
  if (!isRichLayoutEmail(html, hints)) return false;
  const peeled = messageBubbleHtml(message);
  if (!peeled.trim()) {
    // Image-only posters drop every logo in the bubble. The original document
    // is still the card.
    return /<img[\s>/]/i.test(html);
  }
  if (/<img[\s>/]/i.test(peeled)) return true;
  // A data table stays in the note. It does not put the note on a card.
  if (/z8l-grid/.test(peeled)) return false;
  // An unsubscribe footer is a designed-mail signal, not a reason to flatten
  // the letter. The in-thread card renders the original HTML.
  return true;
}

/** Strip Gmail/Outlook layout so a message can sit in a chat bubble. */
export function emailHtmlForBubble(
  html: string,
  hints?: PeelHints,
  options?: { keepQuotes?: boolean },
): string {
  let source = html;
  if (options?.keepQuotes) {
    source = peelDisplayChrome(html, hints);
    if (!source.trim()) return "";
  } else {
    const peeled = peelEmail(html, hints);
    source = peeled.visibleHtml.trim();
    if (!source) {
      if (peeled.signature.trim()) return "";
      source = html;
    }
  }
  const doc = new DOMParser().parseFromString(source, "text/html");
  dropTags(doc, DROP_TAGS);
  if (!options?.keepQuotes) dropQuotedSubtrees(doc);
  dropHiddenPreviews(doc);
  dropBannersAndNotices(doc);
  dropMeetingNoteChrome(doc);
  dropMarketingChrome(doc);
  shapeSuggestedSteps(doc);
  shapeHubSpotActions(doc);
  shapeReadAiActions(doc);
  flattenTables(doc);
  dropDecorativeImages(doc.body);
  const out = doc.createElement("div");
  copySafe(doc.body, out, doc);
  pruneEmpty(out);
  collapseBlankRuns(out);
  trimLeadingBlanks(out);
  trimTrailingBlanks(out);
  return out.innerHTML.trim();
}

export type ForwardedNote = {
  name: string;
  email: string;
  sent: string;
  subject: string;
  html: string;
  /** The note was only a signature. The bubble says they forwarded the thread. */
  signatureOnly?: boolean;
};

/**
 * Outlook and mail-client forwards inside one message, oldest first.
 * Each note is one earlier message. The sender's own reply stays out.
 * Gmail puts the letter in a quote block (`gmail_attr`). That block is a message, not trimmed history.
 */
export function parseForwardedThread(rawHtml: string): ForwardedNote[] {
  const html = rawHtml.trim();
  if (!html || !/from\s*:/i.test(html)) return [];
  if (looksLikeHtml(html)) {
    const notes = parseHtmlForwarded(html);
    if (notes.length) return notes;
  }
  return parsePlainForwarded(htmlToText(html));
}

/**
 * Notes for the thread. Wait until the message body is the one that will stay.
 * A text body, or HTML that still has cid: images, can look like a forward.
 * The full HTML then replaces it and the rule vanishes.
 */
export function forwardedNotesForMessage(message: {
  isPartial?: boolean;
  htmlBody?: string;
  rawHtmlBody?: string;
  body?: string;
  quotedBody?: string;
  invite?: unknown;
  inviteHint?: unknown;
}): ForwardedNote[] {
  if (message.isPartial) return [];
  if (message.inviteHint && !message.invite) return [];
  const raw = message.rawHtmlBody?.trim() ?? "";
  const html = message.htmlBody?.trim() ?? "";
  // A cid: source is still loading. "cid:" left in an alt is a saved image.
  if (/\bsrc\s*=\s*["']cid:/i.test(`${raw}\n${html}`)) return [];
  if (html && !raw) return [];
  if (raw) return parseForwardedThread(raw);
  if (html) return [];
  return parseForwardedThread(messageForwardSource(message));
}

/** HTML or text that still holds a forwarded letter, including when the visible bubble was peeled empty. */
export function messageForwardSource(message: {
  rawHtmlBody?: string;
  htmlBody?: string;
  body?: string;
  quotedBody?: string;
}): string {
  const raw = message.rawHtmlBody?.trim();
  if (raw) return raw;
  const html = message.htmlBody?.trim() ?? "";
  const body = message.body?.trim() ?? "";
  const quoted = message.quotedBody?.trim() ?? "";
  if (html && /forwarded message|original message|gmail_attr|divRplyFwdMsg/i.test(html)) return html;
  if (quoted && /forwarded message|original message|\bfrom\s*:/i.test(`${body}\n${quoted}`)) {
    return [body, quoted].filter(Boolean).join("\n");
  }
  return html || body;
}

function parseHtmlForwarded(html: string): ForwardedNote[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const labels = forwardSplitElements(doc);
  if (!labels.length) return [];
  labels.forEach((label, index) => {
    const marker = doc.createElement("span");
    marker.setAttribute("data-z8l-fwd", String(index));
    // Outlook often leaves the original letter as a sibling of the wrap. A
    // split inside `divRplyFwdMsg` emits a stray </div> that drops that letter.
    const wrap = outlookReplyWrap(label);
    const anchor = wrap && outlookLetterAfterWrap(wrap) ? wrap : label;
    anchor.before(marker);
  });
  const parts = doc.body.innerHTML.split(/<span data-z8l-fwd="\d+"><\/span>/i);
  const notes: ForwardedNote[] = [];
  for (const part of parts.slice(1)) {
    const note = noteFromPart(part);
    if (note) notes.push(note);
  }
  return oldestFirst(notes);
}

function parsePlainForwarded(text: string): ForwardedNote[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cuts: number[] = [];
  for (let index = 0; index < lines.length; index++) {
    const trimmed = (lines[index] ?? "").trim();
    if (isForwardBanner(trimmed)) {
      cuts.push(index);
      continue;
    }
    if (/^from\s*:/i.test(trimmed) && headerWindow(lines, index) && forwardHeaderCut(lines, index)) {
      cuts.push(index);
    }
  }
  if (!cuts.length) return [];
  const notes: ForwardedNote[] = [];
  for (let index = 0; index < cuts.length; index++) {
    const start = cuts[index]!;
    const end = cuts[index + 1] ?? lines.length;
    const chunk = lines.slice(start, end);
    const meta = readForwardHeader(chunk.join("\n").slice(0, 1600));
    if (!meta) continue;
    const body = bodyLinesAfterHeader(chunk);
    if (body.length < 2) continue;
    const html = emailHtmlForBubble(`<div>${escapeForwardText(body).replaceAll("\n", "<br>")}</div>`, {
      senderName: meta.name,
      senderEmail: meta.email,
      peelSignature: true,
    }, { keepQuotes: true });
    if (!html.trim() || htmlToText(html).trim().length < 2) continue;
    notes.push({ name: meta.name, email: meta.email, sent: meta.sent, subject: meta.subject, html });
  }
  return oldestFirst(notes);
}

function headerWindow(lines: string[], index: number): boolean {
  const window = lines.slice(index, index + 8).join("\n").toLowerCase();
  return (window.includes("sent:") || window.includes("date:")) && (window.includes("to:") || window.includes("subject:"));
}

/**
 * A From/Sent/To block is a forwarded letter when its subject is Fw: or Fwd:,
 * or when it sits under such a letter. A bare subject is the quoted reply.
 * Outlook leaves Re: off the first message in a thread.
 */
function forwardHeaderCut(lines: string[], index: number): boolean {
  const subject = headerSubject(lines, index);
  if (!subject || isReplySubject(subject)) return false;
  if (isForwardSubject(subject)) return true;
  return earlierForward(lines, index);
}

function headerSubject(lines: string[], index: number): string {
  const window = lines.slice(index, index + 12).join("\n");
  return window.match(/subject\s*:\s*(.+)/i)?.[1]?.trim() ?? "";
}

function isReplySubject(subject: string): boolean {
  return /^re\s*:/i.test(subject);
}

function isForwardSubject(subject: string): boolean {
  return /^(?:fw|fwd)\s*:/i.test(subject);
}

/** A forward banner or an Fw: header above this line opens the chain. */
function earlierForward(lines: string[], index: number): boolean {
  for (let cursor = 0; cursor < index; cursor++) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (isForwardBanner(trimmed)) return true;
    if (/^from\s*:/i.test(trimmed) && headerWindow(lines, cursor) && isForwardSubject(headerSubject(lines, cursor))) {
      return true;
    }
  }
  return false;
}

function bodyLinesAfterHeader(lines: string[]): string {
  let seenField = false;
  let index = 0;
  for (; index < lines.length; index++) {
    const trimmed = (lines[index] ?? "").trim();
    if (!trimmed) {
      if (seenField) {
        index += 1;
        break;
      }
      continue;
    }
    if (isForwardBanner(trimmed)) continue;
    if (/^(from|sent|to|cc|bcc|date|subject)\s*:/i.test(trimmed)) {
      seenField = true;
      continue;
    }
    if (!seenField) continue;
    break;
  }
  return lines.slice(index).join("\n").trim();
}

function isForwardBanner(text: string): boolean {
  const core = text
    .trim()
    .toLowerCase()
    .replace(/[^a-z:\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return core === "forwarded message" || core === "begin forwarded message:" || core === "original message";
}

function escapeForwardText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function forwardSplitElements(doc: Document): HTMLElement[] {
  const banners = bannerElements(doc);
  const outlook = forwardLabelElements(doc).filter((el) => !banners.some((banner) => banner.contains(el)));
  const all = [...banners, ...outlook].sort((a, b) => {
    if (a === b) return 0;
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
  const kept: HTMLElement[] = [];
  for (const el of all) {
    if (kept.some((prev) => prev.contains(el))) continue;
    kept.push(el);
  }
  return kept;
}

function bannerElements(doc: Document): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const node of doc.body.querySelectorAll("div, p, span, font, blockquote")) {
    if (!(node instanceof HTMLElement)) continue;
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    const attr = [...node.classList].some((name) => name === "gmail_attr" || name.endsWith("gmail_attr"));
    if (attr && /forwarded message/i.test(text) && /from\s*:/i.test(text)) {
      found.push(node);
      continue;
    }
    if (isForwardBanner(text) && text.length < 80) found.push(node);
  }
  return found;
}

function forwardLabelElements(doc: Document): HTMLElement[] {
  return [...doc.body.querySelectorAll("b, strong")].filter((el): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    if (!/^from:$/i.test((el.textContent ?? "").replace(/\s+/g, " ").trim())) return false;
    return headerFollows(el);
  });
}

function headerFollows(el: HTMLElement): boolean {
  const text = followingText(el, 900);
  if (!/(?:sent|date)\s*:/i.test(text) || !/(?:to|cc|subject)\s*:/i.test(text)) return false;
  const subject = text.match(/subject\s*:\s*([^\n\r]{0,300})/i)?.[1]?.trim() ?? "";
  // A Re: header is the quoted reply. It is already a message in the thread.
  // A bare subject is that reply too, unless it sits inside an Fw: letter.
  if (isReplySubject(subject)) return false;
  if (isForwardSubject(subject)) return true;
  if (outlookForwardOfOriginal(el)) return true;
  if (!subject) return false;
  return nestedInForward(el);
}

/**
 * Outlook forwards the first letter with its original subject (no Fw:). The
 * wrapper is empty or only a signature, then `divRplyFwdMsg`. A reply has new
 * body text above that header, so it stays a quote.
 */
function outlookForwardOfOriginal(el: HTMLElement): boolean {
  const wrap = outlookReplyWrap(el);
  if (!wrap) return false;
  const preamble = precedingBlocks(wrap);
  if (!preamble.trim()) return true;
  if (preambleIsOutlookSignature(wrap)) return true;
  return signatureScore(preamble).pass;
}

function outlookReplyWrap(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el;
  while (node) {
    const id = node.id ?? "";
    if (id === "divRplyFwdMsg" || id.endsWith("divRplyFwdMsg")) return node;
    node = node.parentElement;
  }
  return null;
}

function outlookLetterAfterWrap(wrap: HTMLElement): boolean {
  let node: Node | null = wrap.nextSibling;
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.textContent ?? "").replace(/\s+/g, " ").trim()) return true;
      node = node.nextSibling;
      continue;
    }
    if (!(node instanceof HTMLElement)) {
      node = node.nextSibling;
      continue;
    }
    const id = node.id ?? "";
    if (id === "divRplyFwdMsg" || id.endsWith("divRplyFwdMsg")) {
      node = node.nextSibling;
      continue;
    }
    if ((node.textContent ?? "").replace(/\s+/g, "").length) return true;
    if (node.querySelector("img, table, p, div")) return true;
    node = node.nextSibling;
  }
  return false;
}

function preambleIsOutlookSignature(wrap: HTMLElement): boolean {
  const parts: HTMLElement[] = [];
  let node: Node | null = wrap;
  const body = wrap.ownerDocument?.body ?? null;
  while (node && node !== body) {
    let sib = node.previousSibling;
    while (sib) {
      if (sib instanceof HTMLElement && (sib.textContent ?? "").replace(/\s+/g, "").length) {
        parts.unshift(sib);
      }
      sib = sib.previousSibling;
    }
    node = node.parentNode;
  }
  if (!parts.length) return true;
  return parts.every(isOutlookSignatureChrome);
}

function isOutlookSignatureChrome(el: HTMLElement): boolean {
  if (el.tagName === "HR") return true;
  if (elementLooksLikeSignature(el)) return true;
  const marked = [...el.querySelectorAll("[id], [class]")].find((node) => node instanceof HTMLElement && elementLooksLikeSignature(node));
  if (!(marked instanceof HTMLElement)) return false;
  const outer = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const inner = (marked.textContent ?? "").replace(/\s+/g, " ").trim();
  return Boolean(outer) && outer === inner;
}

function elementLooksLikeSignature(el: HTMLElement): boolean {
  if (/signature/i.test(el.id)) return true;
  return [...el.classList].some((name) => /signature/i.test(name));
}

function precedingBlocks(wrap: HTMLElement): string {
  const lines: string[] = [];
  let node: Node | null = wrap;
  const body = wrap.ownerDocument?.body ?? null;
  while (node && node !== body) {
    let sib = node.previousSibling;
    while (sib) {
      const text = blockPlain(sib);
      if (text) lines.unshift(text);
      sib = sib.previousSibling;
    }
    node = node.parentNode;
  }
  return lines.join("\n").trim();
}

function blockPlain(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!(node instanceof HTMLElement) || node.tagName === "HR") return "";
  const leaves = [...node.querySelectorAll("p, div, li, h1, h2, h3, h4, tr")].filter(
    (el) => !el.querySelector("p, div, li, h1, h2, h3, h4, tr"),
  );
  if (!leaves.length) return (node.textContent ?? "").replace(/\s+/g, " ").trim();
  return leaves
    .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function nestedInForward(el: HTMLElement): boolean {
  let parent = el.parentElement;
  while (parent) {
    for (const label of parent.querySelectorAll("b, strong")) {
      if (!(label instanceof HTMLElement) || label === el || label.contains(el)) continue;
      const position = label.compareDocumentPosition(el);
      if (!(position & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (!/^from:$/i.test((label.textContent ?? "").replace(/\s+/g, " ").trim())) continue;
      const subject = followingText(label, 900).match(/subject\s*:\s*([^\n\r]{0,300})/i)?.[1]?.trim() ?? "";
      if (isForwardSubject(subject)) return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function followingText(el: HTMLElement, max: number): string {
  let out = "";
  const take = (node: Node): boolean => {
    if (out.length >= max) return true;
    if (
      node !== el &&
      node instanceof HTMLElement &&
      (node.tagName === "B" || node.tagName === "STRONG") &&
      /^from:$/i.test((node.textContent ?? "").replace(/\s+/g, " ").trim())
    ) {
      return true;
    }
    if (node.nodeType === Node.TEXT_NODE) out += node.textContent ?? "";
    for (const child of node.childNodes) {
      if (take(child)) return true;
    }
    return false;
  };
  let node: Node | null = el;
  while (node?.parentNode) {
    let sib = node.nextSibling;
    while (sib) {
      if (take(sib)) return out;
      sib = sib.nextSibling;
    }
    node = node.parentNode;
    if (node === el.ownerDocument?.body.parentNode) break;
  }
  return out;
}

function noteFromPart(part: string): ForwardedNote | null {
  const meta = readForwardHeader(htmlToText(part).slice(0, 1200));
  if (!meta) return null;
  const body = rescueContentImages(stripForwardHeader(part));
  const hints = { senderName: meta.name, senderEmail: meta.email, peelSignature: true };
  const html = emailHtmlForBubble(body, hints, { keepQuotes: true });
  if (!html.trim() || (!/<img\b/i.test(html) && htmlToText(html).trim().length < 2)) {
    const plain = htmlToText(body).trim();
    const peeled = plain ? peelPlainSignature(plain, hints) : { body: plain, signature: "" };
    if (peeled.signature && !peeled.body.trim()) {
      return { name: meta.name, email: meta.email, sent: meta.sent, subject: meta.subject, html: "", signatureOnly: true };
    }
    return null;
  }
  return { name: meta.name, email: meta.email, sent: meta.sent, subject: meta.subject, html };
}

function stripForwardHeader(part: string): string {
  const doc = new DOMParser().parseFromString(part, "text/html");
  dropLeadingForwardChrome(doc.body);
  stripHeaderNodes(doc.body);
  dropLeadingBlanks(doc.body);
  return doc.body.innerHTML;
}

function dropLeadingForwardChrome(root: HTMLElement): void {
  let guard = 0;
  while (root.firstChild && guard++ < 16) {
    const node = root.firstChild;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/\u00a0/g, " ").trim();
      if (!text || isForwardBanner(text)) {
        node.remove();
        continue;
      }
      break;
    }
    if (!(node instanceof HTMLElement)) {
      node.remove();
      continue;
    }
    if (node.tagName === "BR" || node.tagName === "HR") {
      node.remove();
      continue;
    }
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    const attr = [...node.classList].some((name) => name === "gmail_attr" || name.endsWith("gmail_attr"));
    if (attr && /forwarded message/i.test(text)) {
      node.remove();
      continue;
    }
    if (isForwardBanner(text) && !node.querySelector("img, table")) {
      node.remove();
      continue;
    }
    break;
  }
}

const HEADER_LABEL = /^(from|sent|to|cc|bcc|date|subject)\s*:$/i;
const HEADER_FIELD = /^(from|sent|to|cc|bcc|date|subject)\s*:/i;

/** Word splits `From:` into `<b>` and the Sent/To/Subject values into a sibling span. */
function isOutlookHeaderBlob(text: string): boolean {
  const folded = text.replace(/\s+/g, " ").trim();
  if (!folded) return false;
  const from = /\bfrom\s*:/i.test(folded);
  const when = /\b(?:sent|date)\s*:/i.test(folded);
  const rest = /\b(?:to|cc|bcc|subject)\s*:/i.test(folded);
  if (from && when && rest) return true;
  return !from && when && rest && folded.length < 500;
}

function isHeaderContinuation(text: string): boolean {
  const folded = text.replace(/\s+/g, " ").trim();
  if (!folded) return true;
  if (/^(hi|hey|hello|dear|good morning|good afternoon|good evening)\b/i.test(folded)) return false;
  if (HEADER_LABEL.test(folded) || HEADER_FIELD.test(folded)) return true;
  if (isOutlookHeaderBlob(folded)) return true;
  if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(folded)) return true;
  if (/^<[^<>\s]+@[^<>\s]+>$/.test(folded)) return true;
  // "Lisa Marlett <a@b>" leftover after a split From: label.
  if (/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(folded) && folded.length < 160 && !/[.!?].{8,}/.test(folded)) {
    return true;
  }
  if (/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+\S/i.test(folded) && folded.length < 90) return true;
  if (/^(?:re|fw|fwd)\s*:/i.test(folded) && folded.length < 220 && !/[.!?].{12,}/.test(folded)) return true;
  // To:/Subject: values: a short name or title without a sentence.
  if (
    folded.length < 80 &&
    !/[.!?…]/.test(folded) &&
    /^[\p{L}][\p{L}'’.-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}'’.-]*){0,6}$/u.test(folded)
  ) {
    return true;
  }
  return false;
}

function stripHeaderNodes(root: HTMLElement): void {
  let phase: "fields" | "done" = "fields";
  let guard = 0;
  while (root.firstChild && phase !== "done" && guard++ < 80) {
    const node = root.firstChild;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/\u00a0/g, " ").trim();
      if (!text || isHeaderContinuation(text)) {
        node.remove();
        continue;
      }
      phase = "done";
      break;
    }
    if (!(node instanceof HTMLElement)) {
      node.remove();
      continue;
    }
    if (node.tagName === "BR" || node.tagName === "HR") {
      node.remove();
      continue;
    }
    const label = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    if (HEADER_LABEL.test(label) && !node.querySelector("img")) {
      node.remove();
      continue;
    }
    if (node.querySelector("b, strong") && HEADER_FIELD.test(label)) {
      if (node.querySelector("img, table")) {
        const tail = tailAfterSubject(node.innerHTML);
        if (tail) node.innerHTML = tail;
        else node.remove();
        phase = "done";
        break;
      }
      if (isOutlookHeaderBlob(label)) {
        node.remove();
        phase = "done";
        break;
      }
      stripHeaderNodes(node);
      if (!(node.textContent ?? "").replace(/\u00a0/g, " ").trim() && !node.querySelector("img, table")) node.remove();
      phase = "done";
      break;
    }
    if (isOutlookHeaderBlob(label) && !node.querySelector("img, table")) {
      node.remove();
      phase = "done";
      continue;
    }
    if (isHeaderContinuation(label) && !node.querySelector("img, table") && label.length < 400) {
      node.remove();
      continue;
    }
    phase = "done";
  }
}

function dropLeadingBlanks(root: HTMLElement): void {
  let guard = 0;
  while (root.firstChild && guard++ < 12) {
    const node = root.firstChild;
    const text = (node.textContent ?? "").replace(/\u00a0/g, " ").trim();
    if (text) break;
    if (node instanceof HTMLElement && node.querySelector("img, table")) break;
    node.remove();
  }
}

function headerLead(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:-{2,}\s*)?(?:begin\s+)?(?:forwarded|original)\s+message\s*:?\s*-*\s*/i, "");
}

function readForwardHeader(text: string): { name: string; email: string; sent: string; subject: string } | null {
  const flat = headerLead(text)
    .replace(/\s*(from|sent|to|cc|bcc|subject|date)\s*:/gi, "\n$1:")
    .trim();
  if (!/^from:/i.test(flat)) return null;
  const lines = flat.split("\n").map((line) => line.trim()).filter(Boolean);
  const field = (label: string) => {
    const line = lines.find((item) => new RegExp(`^${label}:`, "i").test(item));
    return line ? line.replace(new RegExp(`^${label}:\\s*`, "i"), "").trim() : "";
  };
  const from = field("from");
  const sent = field("sent") || field("date");
  const subject = subjectLine(field("subject"));
  const to = field("to");
  if (!from || !sent || (!subject && !to)) return null;
  const email = from.match(/<([^>]+)>/)?.[1]?.trim() || from.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0] || "";
  let name = from
    .replace(/<[^>]*>/g, " ")
    .replace(email, " ")
    .replace(/["']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) name = email.split("@")[0] || "Forwarded";
  return { name, email, sent, subject };
}

function subjectLine(value: string): string {
  const cut = value.search(/\s+(?:hi|hello|hey|dear)\b/i);
  const trimmed = (cut > 0 ? value.slice(0, cut) : value).trim();
  return trimmed.length > 220 ? trimmed.slice(0, 220).trim() : trimmed;
}

function tailAfterSubject(html: string): string {
  const match = html.match(/subject:\s*[\s\S]{0,400}?(?:<br\s*\/?>|<\/div>|<\/p>)/i);
  if (!match || match.index == null) return "";
  const tail = html.slice(match.index + match[0].length).trim();
  const text = tail.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!text && !/<img\b/i.test(tail)) return "";
  return tail;
}

/** A screenshot inside a signature block belongs to the forwarded message. */
function rescueContentImages(html: string): string {
  if (!/<img\b/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = doc.querySelectorAll("#Signature, .gmail_signature, .moz-signature, .apple-mail-signature");
  for (const block of blocks) {
    for (const img of [...block.querySelectorAll("img")]) {
      if (!isForwardContentImage(img)) continue;
      block.parentElement?.insertBefore(img, block);
    }
  }
  return doc.body.innerHTML;
}

function isForwardContentImage(img: HTMLImageElement): boolean {
  const label = `${img.getAttribute("alt") ?? ""} ${img.getAttribute("src") ?? ""}`.toLowerCase();
  if (/logo|signature|icon/.test(label)) return false;
  const width = dimOf(img.getAttribute("width"));
  const height = dimOf(img.getAttribute("height"));
  if (width !== null && height !== null && Math.max(width, height) < 96) return false;
  if ((width !== null && width >= 160) || (height !== null && height >= 160)) return true;
  return width === null && height === null;
}

function dimOf(value: string | null): number | null {
  if (!value) return null;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function oldestFirst(notes: ForwardedNote[]): ForwardedNote[] {
  const times = notes.map((note) => parseForwardedSent(note.sent));
  if (times.some((time) => Number.isNaN(time))) return [...notes].reverse();
  return notes
    .map((note, index) => ({ note, index, time: times[index]! }))
    .sort((a, b) => a.time - b.time || a.index - b.index)
    .map((item) => item.note);
}

/** Mail clients write "December 16, 2026 at 6:13 PM". Date.parse rejects the word "at". */
export function parseForwardedSent(sent: string): number {
  const cleaned = sent
    .replace(/^[A-Za-z]+,\s*/, "")
    .replace(/\s+at\s+/gi, " ")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const time = Date.parse(cleaned);
  return Number.isNaN(time) ? Number.NaN : time;
}

export type MessageBodyHints = {
  hideSignature?: boolean;
  senderName?: string;
  knownSignature?: string;
  /** A signature the user saved. Hide those lines only. */
  exactSignature?: boolean;
};

type BodySource = { id: string; body: string; htmlBody?: string; rawHtmlBody?: string; from: string };

type MessageBodyEntry = { source: string; hintsKey: string; html: string; plain: string };

// Count and chars both bound it: 600 small messages stay instant to reopen, while a run of
// multi-MB newsletter bodies evicts down to ~12M retained chars instead of hundreds of MB.
const messageBodyCache = new BoundedCache<string, MessageBodyEntry>(600, {
  maxWeight: 12_000_000,
  weight: (entry) => entry.source.length + entry.html.length + entry.plain.length,
});

export const messageBodyCacheStats = messageBodyCache;

function messageBodyEntry(message: BodySource, hints: MessageBodyHints): MessageBodyEntry {
  const rawHtml = message.rawHtmlBody?.trim() || message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  const source = rawHtml || message.body;
  const hintsKey = `${hints.hideSignature ? 1 : 0}\u0001${hints.exactSignature ? 1 : 0}\u0001${hints.senderName ?? ""}\u0001${hints.knownSignature ?? ""}\u0001${message.from}\u0001${rawHtml ? "h" : "t"}`;
  return messageBodyCache.memo(
    message.id,
    (cached) => cached.source === source && cached.hintsKey === hintsKey,
    () => {
      const peelHints = {
        senderName: hints.senderName,
        senderEmail: message.from,
        knownSignature: hints.knownSignature,
        exactSignature: hints.exactSignature,
        peelSignature: hints.hideSignature,
      };
      if (rawHtml) {
        const html = emailHtmlForBubble(rawHtml, peelHints);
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
export function emailHtmlForRawDocument(
  html: string,
  options?: { gmailQuotes?: boolean; inlineQuotes?: boolean; dropQuotes?: boolean },
): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  dropTags(doc, RAW_DROP_TAGS);
  sanitizeRawTree(doc.documentElement);
  if (options?.dropQuotes) dropQuotedSubtrees(doc);
  else if (options?.gmailQuotes || options?.inlineQuotes) installGmailQuoteToggles(doc);
  reserveDocumentImages(doc);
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
  reset.textContent = options?.gmailQuotes
    ? RAW_SHEET_CSS
    : options?.inlineQuotes
      ? `${RAW_INLINE_CSS}${QUOTE_TOGGLE_CSS}`
      : RAW_INLINE_CSS;
  head.prepend(reset);
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

const RAW_INLINE_CSS =
  "html,body{margin:0;background:#fff;color-scheme:light;}a:focus,a:focus-visible{outline:2px solid #3d6f9c;outline-offset:2px;border-radius:2px;}";

const QUOTE_TOGGLE_CSS = `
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

const RAW_SHEET_CSS = `${RAW_INLINE_CSS}
body{padding:18px 22px 22px;box-sizing:border-box;}
.z8l-thread-msg{margin:0;padding:2px 0 16px;}
.z8l-thread-msg + .z8l-thread-msg{margin-top:8px;padding-top:18px;border-top:1px solid #ececec;}
.z8l-thread-kicker{margin:0 0 12px;font:600 12px/1.4 ui-sans-serif,system-ui,sans-serif;color:#6b7280;}
${QUOTE_TOGGLE_CSS}`;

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
      dropQuoteSpacersBefore(el);
      let node: ChildNode | null = el;
      while (node) {
        const next: ChildNode | null = node.nextSibling;
        node.parentNode?.removeChild(node);
        node = next;
      }
    }
  }
}

/** Drop the `<br>` spacer Gmail puts between the reply and the quoted block. */
function dropQuoteSpacersBefore(el: Element) {
  let prev = el.previousSibling;
  while (prev) {
    const current = prev;
    prev = current.previousSibling;
    if (current.nodeType === Node.TEXT_NODE) {
      if ((current.textContent ?? "").replace(/\u00a0/g, " ").trim()) break;
      current.parentNode?.removeChild(current);
      continue;
    }
    if (current instanceof HTMLBRElement) {
      current.parentNode?.removeChild(current);
      continue;
    }
    if (current instanceof HTMLElement && current.tagName === "DIV") {
      const text = (current.textContent ?? "").replace(/\u00a0/g, " ").trim();
      if (!text && current.querySelector("br") && !current.querySelector("img, hr, table")) {
        current.parentNode?.removeChild(current);
        continue;
      }
    }
    break;
  }
}

/** A header logo and the legal footer of a marketing mail. The pitch stays. */
function dropMarketingChrome(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const img of [...root.querySelectorAll("img")]) {
    if (img.tagName !== "IMG") continue;
    const src = img.getAttribute("src") ?? "";
    if (isEmbeddedPhoto(src)) continue;
    const width = parseDim(img.getAttribute("width"));
    const height = parseDim(img.getAttribute("height"));
    const label = `${img.getAttribute("alt") ?? ""} ${src}`;
    const logo =
      /logo|wordmark/i.test(label) ||
      (width !== null && width <= 240 && (height === null || height <= 96));
    if (logo) removeImageNode(img as HTMLImageElement);
  }
  const footer = /unsubscribe|manage your (email )?preferences|privacy policy|produced and distributed|all rights reserved|copyright\s*©|©\s*\d{4}|this email was sent to|do you want to stop receiving|turn off .+ notifications|^hubspot, inc\b/i;
  let strippedHeroFooter = false;
  for (const el of [...root.querySelectorAll("p, div, td, li")]) {
    if (!el.isConnected || el.querySelector("h1, h2, h3")) continue;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 420) continue;
    const marketing = footer.test(text);
    const chrome = isMailingAddressFooter(text) || isProductAboutFooter(text);
    if (!marketing && !chrome) continue;
    // Address/tagline matches must be the cell itself. A wrapper that also holds the invite would match.
    if (!marketing && el.querySelector("table, a, p, div, td, li, img")) continue;
    el.remove();
    if (marketing) strippedHeroFooter = true;
  }
  if (!strippedHeroFooter) return;
  for (const img of [...root.querySelectorAll("img")]) {
    if (img.tagName !== "IMG" || !img.isConnected) continue;
    const src = img.getAttribute("src") ?? "";
    if (isEmbeddedPhoto(src)) continue;
    const width = parseDim(img.getAttribute("width"));
    if (width !== null && width >= 300) removeImageNode(img as HTMLImageElement);
  }
}

/** Company HQ line: "760 Market Street, Floor 10, San Francisco, CA, 94102". Not "meet me at …". */
function isMailingAddressFooter(text: string): boolean {
  const folded = text.replace(/\s+/g, " ").trim();
  if (folded.length < 20 || folded.length > 160) return false;
  return /^\d{1,5}\s+\S(?:[^?]{8,140})\b(?:street|st\.?|avenue|ave\.?|boulevard|blvd\.?|road|rd\.?|lane|ln\.?|drive|dr\.?|way|floor|suite|ste\.?)\b[^?]*,\s*[A-Z]{2},?\s*\d{5}(?:-\d{4})?$/i.test(
    folded,
  );
}

/** Trailing product-about copy, not a sentence the sender wrote. */
function isProductAboutFooter(text: string): boolean {
  const folded = text.replace(/\s+/g, " ").trim();
  if (folded.length < 70 || folded.length > 400) return false;
  if (folded.includes("?")) return false;
  if (/\b(?:invited you|accept invitation|view the file)\b/i.test(folded)) return false;
  return (
    /\bis where (?:teams|people|designers|we|you)\b/i.test(folded) ||
    /\bfull-stack for (?:creating|building|collaborating)\b/i.test(folded)
  );
}

function dropMeetingNoteChrome(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const el of [...root.querySelectorAll("[role='contentinfo'], address")]) el.remove();
  for (const link of [...root.querySelectorAll("a")]) {
    const href = link.getAttribute("href") ?? "";
    const text = (link.textContent ?? "").replace(/\s+/g, " ").trim();
    if (/qualtrics\.com/i.test(href) || /^notes by gemini$/i.test(text)) link.remove();
  }
  for (const el of [...root.querySelectorAll("div, p, span")]) {
    if (!el.isConnected || el.querySelector("table, ul, li")) continue;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 220) continue;
    if (
      /^is the content of this email helpful\??$/i.test(text) ||
      /^you have received this email because meeting artifacts/i.test(text) ||
      /^google llc, 1600 amphitheatre/i.test(text) ||
      /^notes by gemini$/i.test(text)
    ) {
      el.remove();
    }
  }
}

function isStepsHeading(el: Element): boolean {
  if (el.querySelector("table")) return false;
  return /^suggested next steps$/i.test((el.textContent ?? "").replace(/\s+/g, " ").trim());
}

function followingTable(heading: Element): HTMLTableElement | null {
  let node: Element | null = heading;
  for (let depth = 0; depth < 4 && node; depth += 1) {
    let sib = node.nextElementSibling;
    while (sib) {
      if (sib.tagName === "TABLE") return sib as HTMLTableElement;
      const nested = sib.querySelector("table");
      const text = (sib.textContent ?? "").replace(/\s+/g, " ").trim();
      if (nested && text.startsWith("[")) return nested as HTMLTableElement;
      if (text) break;
      sib = sib.nextElementSibling;
    }
    node = node.parentElement;
  }
  return null;
}

function actionTitle(text: string): string {
  const body = text.replace(/^\[[^\]]+\]\s*/, "");
  const head = body.split(":")[0]?.trim() || body;
  return head.slice(0, 200);
}

const READ_AI_ACTION =
  /^([A-Z][\p{L}'-]{1,24}(?:\s+[A-Z][\p{L}'-]{1,24})?)\s+(?:will|committed to)\s+(\S[\s\S]+)$/u;

/** Read AI report: "Carly will …" bullets under Action Items, with a Linear button. */
function shapeReadAiActions(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const label of [...root.querySelectorAll("div, p, td, h2, h3, span")]) {
    const heading = (label.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!/^action items:?$/i.test(heading) || label.querySelector("table")) continue;
    let made = 0;
    for (const table of [...root.querySelectorAll("table")]) {
      if (!(label.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (table.querySelector("table")) continue;
      const line = (table.textContent ?? "").replace(/\s+/g, " ").replace(/^[^A-Za-z]+/, "").trim();
      if (/^see all \d+ action items/i.test(line)) break;
      const named = line.match(READ_AI_ACTION);
      if (!named?.[1] || !named[2]) {
        if (made) break;
        continue;
      }
      table.replaceWith(noteAction(doc, named[1].trim(), named[2].trim()));
      made += 1;
    }
  }
}

function noteAction(doc: Document, who: string, task: string): HTMLDivElement {
  const block = doc.createElement("div");
  block.className = "z8l-note-action";
  const name = doc.createElement("span");
  name.className = "z8l-note-who";
  name.textContent = who;
  const body = doc.createElement("span");
  body.className = "z8l-note-task";
  body.textContent = task;
  const link = doc.createElement("a");
  link.className = "z8l-linear-make";
  link.setAttribute("data-linear-title", task.slice(0, 200));
  link.setAttribute("data-linear-detail", task);
  link.setAttribute("data-linear-assignee", who);
  link.textContent = "Linear";
  block.append(name, body, link);
  return block;
}

/** HubSpot recording mail: "Name: task" lines under Action items. */
function shapeHubSpotActions(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const label of [...root.querySelectorAll("p, div, strong, h2, h3")]) {
    const heading = (label.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!/^action items:?$/i.test(heading)) continue;
    const start = label.closest("p, div, h2, h3") ?? label;
    let sib = start.nextElementSibling;
    while (sib && sib.tagName !== "UL" && !sib.querySelector("li")) sib = sib.nextElementSibling;
    const list = sib?.tagName === "UL" ? sib : sib?.querySelector("ul");
    if (!list) continue;
    const frag = doc.createDocumentFragment();
    for (const li of [...list.querySelectorAll(":scope > li")]) {
      const line = (li.textContent ?? "").replace(/\s+/g, " ").trim();
      const named = line.match(/^([^:]{2,48}):\s+(\S.*)$/);
      if (!named?.[1] || !named[2]) continue;
      frag.append(noteAction(doc, named[1].trim(), named[2].trim()));
    }
    if (frag.childNodes.length) list.replaceWith(frag);
  }
}

function shapeSuggestedSteps(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const heading of [...root.querySelectorAll("div, p, h1, h2, h3, h4, strong")].filter(isStepsHeading)) {
    const table = followingTable(heading);
    if (!table?.isConnected) continue;
    const frag = doc.createDocumentFragment();
    for (const row of [...table.querySelectorAll("tr")]) {
      const text = (row.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!/^\[.+\]\s+\S/.test(text)) continue;
      const named = text.match(/^\[([^\]]+)\]\s*([\s\S]+)$/);
      const who = named?.[1]?.trim() ?? "";
      const task = (named?.[2] ?? text).trim();
      const block = doc.createElement("div");
      block.className = "z8l-note-action";
      if (who) {
        const name = doc.createElement("span");
        name.className = "z8l-note-who";
        name.textContent = who;
        block.append(name);
      }
      const label = doc.createElement("span");
      label.className = "z8l-note-task";
      label.textContent = task;
      const link = doc.createElement("a");
      link.className = "z8l-linear-make";
      link.setAttribute("data-linear-title", actionTitle(text));
      link.setAttribute("data-linear-detail", task);
      if (who) link.setAttribute("data-linear-assignee", who);
      link.textContent = "Linear";
      block.append(label, link);
      frag.append(block);
    }
    if (frag.childNodes.length) table.replaceWith(frag);
  }
}

/** A preview line mail clients hide. The bubble already shows the same words in the message. */
function dropHiddenPreviews(doc: Document) {
  const root = doc.body ?? doc.documentElement;
  if (!root) return;
  for (const el of [...root.querySelectorAll("div, span, p, td, th, tr, table")]) {
    const style = el.getAttribute("style") ?? "";
    if (/display\s*:\s*none/i.test(style) || /max-height\s*:\s*0/i.test(style) || /mso-hide\s*:\s*all/i.test(style)) {
      el.remove();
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
  const folded = text.replace(/\s+/g, " ").trim();
  if (!/^(CAUTION:\s*)?This e-?mail originated from outside/i.test(folded)) return false;
  // A wrapper that also holds the letter is not the banner.
  if (/\b(good afternoon|good morning|good evening|hello|dear)\b/i.test(folded) && folded.length > 280) {
    return false;
  }
  return folded.length <= 400;
}

function isLegalNotice(text: string): boolean {
  if (!/^(NOTE|NOTICE|CONFIDENTIALITY NOTICE|DISCLAIMER)\s*:/i.test(text)) return false;
  return /confidential|privileged|privacy act|intended (only )?for/i.test(text);
}

function flattenTables(doc: Document) {
  // Deepest first, so a grid nested in a layout table is kept and the wrapper still unwraps.
  const tables = [...doc.querySelectorAll("table")].reverse();
  for (const table of tables) {
    if (isDataTable(table)) {
      markDataTable(table);
      continue;
    }
    const frag = doc.createDocumentFragment();
    for (const row of ownRows(table)) {
      const block = doc.createElement("div");
      const cells = ownCells(row);
      cells.forEach((cell, i) => {
        while (cell.firstChild) block.appendChild(cell.firstChild);
        if (i < cells.length - 1) block.appendChild(doc.createTextNode(" "));
      });
      frag.appendChild(block);
    }
    table.replaceWith(frag);
  }
}

/** A grid of short cells, not the one-column tables mail clients use for layout. */
function isDataTable(table: Element): boolean {
  if (table.querySelector("table")) return false;
  const rows = ownRows(table);
  if (rows.length < 2) return false;
  const widths = rows.map(colCount);
  const widest = Math.max(...widths);
  if (widest < 2) return false;
  const gridRows = widths.filter((width) => width >= 2).length;
  if (gridRows < 2 || gridRows / rows.length < 0.6) return false;
  // A gutter column of empty cells is layout. A real grid fills two cells on two rows.
  const filledRows = rows.filter((row) => ownCells(row).filter(cellHasText).length >= 2).length;
  if (filledRows < 2) return false;
  let textLen = 0;
  let cells = 0;
  for (const row of rows) {
    for (const cell of ownCells(row)) {
      cells += 1;
      textLen += (cell.textContent ?? "").replace(/\s+/g, " ").trim().length;
    }
  }
  if (cells < 4) return false;
  if (textLen / cells > 280) return false;
  // A sentence is a list, not a column. Spreadsheet cells stay short.
  let longest = 0;
  for (const row of rows) {
    for (const cell of ownCells(row)) {
      const len = (cell.textContent ?? "").replace(/\s+/g, " ").trim().length;
      if (len > longest) longest = len;
    }
  }
  return longest <= 96;
}

function markDataTable(table: Element) {
  for (const row of ownRows(table)) {
    if (!ownCells(row).some(cellHasText)) row.remove();
  }
  table.classList.add("z8l-grid");
  if (table.querySelector("th")) return;
  ownRows(table)[0]?.classList.add("z8l-grid-head");
}

function ownRows(table: Element): Element[] {
  const rows: Element[] = [];
  for (const child of table.children) {
    const tag = child.tagName;
    if (tag === "TR") rows.push(child);
    else if (tag === "THEAD" || tag === "TBODY" || tag === "TFOOT") {
      for (const row of child.children) if (row.tagName === "TR") rows.push(row);
    }
  }
  return rows;
}

function ownCells(row: Element): Element[] {
  return [...row.children].filter((el) => el.tagName === "TD" || el.tagName === "TH");
}

function cellHasText(cell: Element): boolean {
  const text = (cell.textContent ?? "").replace(/[\s\u00a0\u00ad\u034f\u200b-\u200d\ufeff\u2060]/g, "");
  return text.length > 0;
}

function colCount(row: Element): number {
  let count = 0;
  for (const cell of ownCells(row)) {
    const span = Number(cell.getAttribute("colspan") || "1");
    count += Number.isFinite(span) && span > 0 ? Math.min(span, 20) : 1;
  }
  return count;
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
    if (tag === "A" && child.classList.contains("z8l-linear-make")) {
      next.className = "z8l-linear-make";
      const title = child.getAttribute("data-linear-title");
      const detail = child.getAttribute("data-linear-detail");
      const assignee = child.getAttribute("data-linear-assignee");
      if (title) next.setAttribute("data-linear-title", title);
      if (detail) next.setAttribute("data-linear-detail", detail);
      if (assignee) next.setAttribute("data-linear-assignee", assignee);
    } else if (tag === "A") {
      const href = safeHref(child.getAttribute("href"));
      if (href) next.setAttribute("href", href);
      if (isMentionLink(child)) {
        next.className = MENTION_CLASS;
        const email = mentionAddress(child);
        if (email) next.setAttribute("data-mention", email);
      } else {
        next.setAttribute("target", "_blank");
        next.setAttribute("rel", "noreferrer noopener");
      }
    } else if (tag === "DIV" && child.classList.contains("z8l-note-action")) {
      next.className = "z8l-note-action";
    } else if (tag === "SPAN" && child.classList.contains("z8l-note-who")) {
      next.className = "z8l-note-who";
    } else if (tag === "SPAN" && child.classList.contains("z8l-note-task")) {
      next.className = "z8l-note-task";
    } else if (tag === "TABLE") {
      next.className = "z8l-grid";
    } else if (tag === "TR" && child.classList.contains("z8l-grid-head")) {
      next.className = "z8l-grid-head";
    } else if (tag === "TD" || tag === "TH") {
      copySpan(child, next, "colspan");
      copySpan(child, next, "rowspan");
    }
    copySafe(child, next, sourceDoc);
    if (tag === "DIV" || tag === "P") markBlockGap(child, next);
    if (tag === "TABLE") {
      const scroll = doc.createElement("div");
      scroll.className = "z8l-grid-scroll";
      scroll.appendChild(next);
      const frame = doc.createElement("div");
      frame.className = "z8l-grid-frame";
      frame.appendChild(gridFullButton(doc));
      frame.appendChild(scroll);
      into.appendChild(frame);
    } else {
      into.appendChild(next);
    }
  }
}

function safeImage(doc: Document, sourceDoc: Document, source: HTMLElement): HTMLImageElement | null {
  const raw = (source.getAttribute("src") ?? "").trim();
  const src = resolveImageSrc(sourceDoc, raw);
  if (!isSafeImageSrc(src)) return null;
  if (isSpacerImage(source, src)) return null;
  const remote = /^https?:/i.test(src);
  if (remote && !remoteImagesAllowed()) return null;
  const img = doc.createElement("img");
  img.setAttribute("src", remote ? `z8l-img://local/?u=${encodeURIComponent(src)}` : src);
  if (remote) img.setAttribute("data-remote-src", src);
  img.setAttribute("referrerpolicy", "no-referrer");
  if (!isEmbeddedPhoto(src)) img.className = "mail-remote";
  const alt = (source.getAttribute("alt") ?? "").trim();
  if (alt) img.setAttribute("alt", alt);
  const width = pixelLength(source.getAttribute("width"));
  const height = pixelLength(source.getAttribute("height"));
  if (width) img.setAttribute("width", String(width));
  if (height) img.setAttribute("height", String(height));
  reserveImageElement(img, "bubble");
  return img;
}

/** A box the picture keeps before its bytes arrive, so the bubble does not grow on load. */
export const IMAGE_RESERVE_PX = 160;

function pixelLength(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.endsWith("%")) return null;
  const n = Number.parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 2) return null;
  return Math.round(n);
}

function reserveImageElement(img: HTMLImageElement, surface: "bubble" | "document") {
  const src = img.getAttribute("src") ?? "";
  if (isSpacerImage(img, src)) return;
  const width = pixelLength(img.getAttribute("width")) ?? pixelLength(styleValue(img, "width"));
  const height = pixelLength(img.getAttribute("height")) ?? pixelLength(styleValue(img, "height"));
  if (width && height) {
    img.setAttribute("width", String(width));
    img.setAttribute("height", String(height));
    img.style.setProperty("aspect-ratio", `${width} / ${height}`, "important");
    img.style.setProperty("max-width", "100%", "important");
    img.style.setProperty("height", "auto", "important");
    return;
  }
  img.classList.add("z8l-img-reserve");
  if (surface !== "document") return;
  // Designed mail already sizes pictures with tables, % widths, and height=auto.
  // A 160px gray box is a layout, not a placeholder.
  if (hasLaidOutSize(img)) {
    img.style.setProperty("max-width", "100%", "important");
    return;
  }
  img.style.setProperty("display", "block", "important");
  img.style.setProperty("width", "100%", "important");
  img.style.setProperty("max-width", "100%", "important");
  img.style.setProperty("height", `${IMAGE_RESERVE_PX}px`, "important");
  img.style.setProperty("object-fit", "contain", "important");
  img.style.setProperty("background", "#f4f5f7", "important");
}

function hasLaidOutSize(img: HTMLImageElement): boolean {
  for (const value of [img.getAttribute("width"), img.getAttribute("height"), styleValue(img, "width"), styleValue(img, "height")]) {
    if (value && value.trim() && value.trim().toLowerCase() !== "auto") return true;
  }
  return false;
}

function reserveDocumentImages(doc: Document) {
  for (const img of doc.querySelectorAll("img")) reserveImageElement(img as HTMLImageElement, "document");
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
  if (lower.startsWith("blob:") || lower.startsWith("z8l-blob:") || lower.startsWith("z8l-img:")) return true;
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

/** A paragraph gap the author set with margin. Chat bubbles drop other styles, so this one is kept as a class. */
function markBlockGap(source: HTMLElement, next: HTMLElement) {
  if (gapSide(source, "top")) next.classList.add("z8l-gap-before");
  if (gapSide(source, "bottom")) next.classList.add("z8l-gap-after");
}

function gapSide(el: HTMLElement, side: "top" | "bottom"): boolean {
  const direct = styleValue(el, side === "top" ? "margin-top" : "margin-bottom");
  if (direct != null) return lengthIsGap(direct);
  const margin = styleValue(el, "margin");
  if (!margin) return false;
  return lengthIsGap(marginBox(margin, side));
}

function marginBox(margin: string, side: "top" | "bottom"): string {
  const parts = margin.trim().split(/\s+/);
  if (parts.length <= 2) return parts[0] ?? "0";
  return side === "top" ? parts[0] : parts[2];
}

function lengthIsGap(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (!v || v === "auto") return false;
  const n = Number.parseFloat(v);
  if (!Number.isFinite(n) || n <= 0) return false;
  if (v.endsWith("em") || v.endsWith("rem")) return n >= 0.5;
  if (v.endsWith("pt")) return n >= 6;
  if (v.endsWith("%")) return false;
  return n >= 8;
}

function safeHref(raw: string | null): string | null {
  if (!raw) return null;
  const href = raw.trim();
  if (!href) return null;
  const lower = href.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:") || lower.startsWith("data:")) return null;
  try {
    const url = new URL(href);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return href;
    return null;
  } catch {
    if (href.startsWith("//")) {
      try {
        const url = new URL(`https:${href}`);
        return url.protocol === "https:" ? href : null;
      } catch {
        return null;
      }
    }
    if (isRelativeUrl(href)) return href;
    return null;
  }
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
  if (lower.startsWith("cid:") || lower.startsWith("blob:") || lower.startsWith("z8l-blob:") || lower.startsWith("z8l-img:")) return value;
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

function gridFullButton(doc: Document): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "z8l-grid-full";
  button.setAttribute("aria-label", "View full screen");
  button.setAttribute("data-z8l-grid-full", "");
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({
    width: "14",
    height: "14",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.75",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  })) {
    svg.setAttribute(name, value);
  }
  for (const d of ["M15 3h6v6", "m21 3-7 7", "m3 21 7-7", "M9 21H3v-6"]) {
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  button.appendChild(svg);
  return button;
}

function copySpan(from: HTMLElement, to: HTMLElement, name: "colspan" | "rowspan") {
  const span = Number(from.getAttribute(name) || "");
  if (Number.isFinite(span) && span > 1 && span <= 20) to.setAttribute(name, String(span));
}

function pruneEmpty(root: Element) {
  const visit = (el: Element) => {
    if (el.tagName === "BUTTON" || el.hasAttribute("data-z8l-grid-full")) return;
    for (const child of [...el.children]) visit(child);
    if (VOID_KEEP.has(el.tagName) || el === root || TABLE_STRUCTURE.has(el.tagName)) return;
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

/** Drop the blank line Outlook puts above the greeting. */
function trimLeadingBlanks(root: Element) {
  stripEdgeBreaks(root, "firstChild");
}

/** Drop signature spacers and contenteditable leftover `<br>`s at the end of a bubble. */
function trimTrailingBlanks(root: Element) {
  stripEdgeBreaks(root, "lastChild");
}

function stripEdgeBreaks(el: Element, edge: "firstChild" | "lastChild") {
  if (el.tagName === "PRE") return;
  while (el[edge]) {
    const node = el[edge];
    if (!node) break;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      const trimmed = edge === "firstChild" ? text.replace(/^[\s\u00a0]+/g, "") : text.replace(/[\s\u00a0]+$/g, "");
      if (!trimmed) {
        el.removeChild(node);
        continue;
      }
      if (trimmed !== text) node.textContent = trimmed;
      break;
    }
    if (node instanceof HTMLBRElement) {
      el.removeChild(node);
      continue;
    }
    if (node instanceof HTMLElement) {
      stripEdgeBreaks(node, edge);
      if (isBlankNode(node)) {
        el.removeChild(node);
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
