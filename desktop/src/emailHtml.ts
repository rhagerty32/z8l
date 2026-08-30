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

export function looksLikeHtml(value: string): boolean {
  return /<[a-z][\s\S]*>/i.test(value);
}

/** Strip Gmail/Outlook layout so a message can sit in a chat bubble. */
export function emailHtmlForBubble(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  dropTags(doc, DROP_TAGS);
  flattenTables(doc);
  const out = doc.createElement("div");
  copySafe(doc.body, out);
  pruneEmpty(out);
  collapseBlankRuns(out);
  trimTrailingBlanks(out);
  return out.innerHTML.trim();
}

function dropTags(doc: Document, tags: Set<string>) {
  for (const tag of tags) {
    for (const node of [...doc.querySelectorAll(tag.toLowerCase())]) node.remove();
  }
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

function copySafe(from: Node, into: Element) {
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
      const img = safeImage(doc, child);
      if (img) into.appendChild(img);
      continue;
    }
    if (!KEEP_TAGS.has(tag)) {
      copySafe(child, into);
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
    copySafe(child, next);
    into.appendChild(next);
  }
}

function safeImage(doc: Document, source: HTMLElement): HTMLImageElement | null {
  const src = (source.getAttribute("src") ?? "").trim();
  if (!isSafeImageSrc(src)) return null;
  if (isSpacerImage(source, src)) return null;
  const img = doc.createElement("img");
  img.setAttribute("src", src);
  const alt = (source.getAttribute("alt") ?? "").trim();
  if (alt) img.setAttribute("alt", alt);
  return img;
}

function isSafeImageSrc(src: string): boolean {
  const lower = src.toLowerCase();
  if (!src || lower.startsWith("cid:")) return false;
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
  if (node.querySelector("img, hr")) return false;
  const text = (node.textContent ?? "").replace(/\u00a0/g, " ").trim();
  return !text;
}
