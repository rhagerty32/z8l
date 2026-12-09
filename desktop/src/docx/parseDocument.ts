/**
 * Turn word/document.xml (and the style, numbering, and relationship parts) into a document.
 * The XML walk is ours so it runs in the renderer and in Node tests without a Word library.
 */

import { decodeXmlEntities, elements, parseAttrs } from "../sheet/xml.ts";
import {
  MAX_DOCX_BLOCKS,
  MAX_DOCX_CHARS,
  type DocxBlock,
  type DocxCell,
  type DocxDocument,
  type DocxInline,
  type DocxParagraph,
  type DocxTable,
  type DocxText,
} from "./model.ts";

export type DocxRel = { kind: "hyperlink" | "image"; target: string };

type Token =
  | { t: "open"; name: string; attrs: Record<string, string> }
  | { t: "empty"; name: string; attrs: Record<string, string> }
  | { t: "close"; name: string }
  | { t: "text"; text: string };

export type DocxContext = {
  rels: Map<string, DocxRel>;
  /** styleId (lower case) -> heading level 1–6. */
  styles: Map<string, number>;
  /** `${numId}:${ilvl}` -> bullet or number. */
  numbering: Map<string, "bullet" | "number">;
  /** Relationship id -> data URL. */
  images: Map<string, string>;
};

type RunFlags = { bold: boolean; italic: boolean; underline: boolean; strike: boolean };

const NO_FLAGS: RunFlags = { bold: false, italic: false, underline: false, strike: false };

function localName(qualified: string): string {
  const i = qualified.indexOf(":");
  return (i < 0 ? qualified : qualified.slice(i + 1)).toLowerCase();
}

/** Tags and text, in order. Comments and processing instructions are dropped. */
export function tokenizeXml(xml: string): Token[] {
  const cleaned = xml.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const out: Token[] = [];
  // Non-greedy attributes so the slash in <w:b/> stays the empty-element mark, not part of the attributes.
  const re = /<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)\s*>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) {
    if (m[5] !== undefined) {
      if (m[5]) out.push({ t: "text", text: decodeXmlEntities(m[5]) });
      continue;
    }
    const name = localName(m[2]);
    if (m[1] === "/") {
      out.push({ t: "close", name });
      continue;
    }
    const attrs = parseAttrs(m[3] ?? "");
    out.push(m[4] === "/" ? { t: "empty", name, attrs } : { t: "open", name, attrs });
  }
  return out;
}

function readElement(tokens: Token[], at: { i: number }): { name: string; attrs: Record<string, string>; inner: Token[] } | null {
  const tok = tokens[at.i];
  if (!tok || (tok.t !== "open" && tok.t !== "empty")) return null;
  at.i += 1;
  if (tok.t === "empty") return { name: tok.name, attrs: tok.attrs, inner: [] };
  const inner: Token[] = [];
  let depth = 1;
  while (at.i < tokens.length && depth > 0) {
    const cur = tokens[at.i];
    at.i += 1;
    if (cur.t === "open" && cur.name === tok.name) depth += 1;
    else if (cur.t === "close" && cur.name === tok.name) {
      depth -= 1;
      if (depth === 0) break;
    }
    inner.push(cur);
  }
  return { name: tok.name, attrs: tok.attrs, inner };
}

function textOf(tokens: Token[]): string {
  let out = "";
  for (const tok of tokens) if (tok.t === "text") out += tok.text;
  return out;
}

function flagOn(attrs: Record<string, string>): boolean {
  const v = (attrs.val ?? "").toLowerCase();
  return v !== "0" && v !== "false" && v !== "off" && v !== "none";
}

function readFlags(tokens: Token[]): RunFlags {
  const flags = { ...NO_FLAGS };
  const at = { i: 0 };
  while (at.i < tokens.length) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    const on = flagOn(el.attrs);
    if (el.name === "b" || el.name === "bcs") flags.bold = on;
    else if (el.name === "i" || el.name === "ics") flags.italic = on;
    else if (el.name === "u") flags.underline = on;
    else if (el.name === "strike" || el.name === "dstrike") flags.strike = on;
  }
  return flags;
}

function headingFromName(name: string): number {
  const s = name.toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "title") return 1;
  if (s === "subtitle") return 2;
  const match = /^(?:heading|h)([1-6])$/.exec(s);
  return match ? Number(match[1]) : 0;
}

/** styleId -> heading level, from the style's name or outline level. */
export function readStyles(xml: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const style of elements(xml, "style")) {
    const id = style.attrs.styleId;
    if (!id) continue;
    let level = headingFromName(id);
    for (const name of elements(style.inner, "name")) {
      const fromName = headingFromName(name.attrs.val ?? "");
      if (fromName) level = fromName;
    }
    for (const outline of elements(style.inner, "outlineLvl")) {
      const n = Number(outline.attrs.val);
      if (Number.isFinite(n) && n >= 0 && n <= 5) level = n + 1;
    }
    if (level) map.set(id.toLowerCase(), level);
  }
  return map;
}

/** `${numId}:${ilvl}` -> bullet or numbered. Missing levels stay bullets when a paragraph asks. */
export function readNumbering(xml: string): Map<string, "bullet" | "number"> {
  const abstracts = new Map<string, Map<string, "bullet" | "number">>();
  for (const abs of elements(xml, "abstractNum")) {
    const id = abs.attrs.abstractNumId;
    if (!id) continue;
    const levels = new Map<string, "bullet" | "number">();
    for (const lvl of elements(abs.inner, "lvl")) {
      const ilvl = lvl.attrs.ilvl ?? "0";
      let kind: "bullet" | "number" = "number";
      for (const fmt of elements(lvl.inner, "numFmt")) {
        const v = (fmt.attrs.val ?? "").toLowerCase();
        kind = v === "bullet" || v === "none" ? "bullet" : "number";
      }
      levels.set(ilvl, kind);
    }
    abstracts.set(id, levels);
  }
  const out = new Map<string, "bullet" | "number">();
  for (const num of elements(xml, "num")) {
    const numId = num.attrs.numId;
    if (!numId) continue;
    let absId = "";
    for (const abs of elements(num.inner, "abstractNumId")) absId = abs.attrs.val ?? "";
    const levels = abstracts.get(absId);
    if (!levels) continue;
    for (const [ilvl, kind] of levels) out.set(`${numId}:${ilvl}`, kind);
  }
  return out;
}

export function parseRels(xml: string): Map<string, DocxRel> {
  const map = new Map<string, DocxRel>();
  for (const rel of elements(xml, "Relationship")) {
    const id = rel.attrs.Id ?? rel.attrs.id;
    const type = (rel.attrs.Type ?? rel.attrs.type ?? "").toLowerCase();
    const target = rel.attrs.Target ?? rel.attrs.target ?? "";
    if (!id || !target) continue;
    if (type.endsWith("/hyperlink")) map.set(id, { kind: "hyperlink", target });
    else if (type.endsWith("/image")) map.set(id, { kind: "image", target });
  }
  return map;
}

function safeHref(target: string): string | undefined {
  const trimmed = target.trim();
  if (!trimmed || trimmed.startsWith("#")) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return url.href;
  } catch {
    return undefined;
  }
  return undefined;
}

function findEmbed(tokens: Token[]): string | null {
  const at = { i: 0 };
  while (at.i < tokens.length) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    if (tok.attrs.embed) return tok.attrs.embed;
    if ((tok.name === "blip" || tok.name === "imagedata") && tok.attrs.id) return tok.attrs.id;
    const el = readElement(tokens, at);
    if (!el) break;
    const nested = findEmbed(el.inner);
    if (nested) return nested;
  }
  return null;
}

type Budget = { chars: number; truncated: boolean };

function pushText(out: DocxInline[], text: string, flags: RunFlags, href: string | undefined, budget: Budget): void {
  if (!text || budget.truncated) return;
  const room = MAX_DOCX_CHARS - budget.chars;
  if (room <= 0) {
    budget.truncated = true;
    return;
  }
  const slice = text.length > room ? text.slice(0, room) : text;
  budget.chars += slice.length;
  if (slice.length < text.length) budget.truncated = true;
  const prev = out[out.length - 1];
  if (
    prev &&
    prev.type === "text" &&
    prev.bold === (flags.bold || undefined) &&
    prev.italic === (flags.italic || undefined) &&
    prev.underline === (flags.underline || undefined) &&
    prev.strike === (flags.strike || undefined) &&
    prev.href === href
  ) {
    prev.text += slice;
    return;
  }
  const run: DocxText = { type: "text", text: slice };
  if (flags.bold) run.bold = true;
  if (flags.italic) run.italic = true;
  if (flags.underline) run.underline = true;
  if (flags.strike) run.strike = true;
  if (href) run.href = href;
  out.push(run);
}

function parseRun(tokens: Token[], href: string | undefined, out: DocxInline[], ctx: DocxContext, budget: Budget): void {
  let flags = NO_FLAGS;
  const at = { i: 0 };
  let pending = "";
  const flush = () => {
    if (!pending) return;
    pushText(out, pending, flags, href, budget);
    pending = "";
  };
  while (at.i < tokens.length && !budget.truncated) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    if (el.name === "rpr") flags = readFlags(el.inner);
    else if (el.name === "t") pending += textOf(el.inner);
    else if (el.name === "tab") pending += "\t";
    else if (el.name === "br" || el.name === "cr") pending += "\n";
    else if (el.name === "drawing" || el.name === "pict" || el.name === "object") {
      flush();
      const id = findEmbed(el.inner);
      const src = id ? ctx.images.get(id) : undefined;
      if (src) out.push({ type: "image", src });
    }
  }
  flush();
}

function parseInlines(tokens: Token[], href: string | undefined, out: DocxInline[], ctx: DocxContext, budget: Budget): void {
  const at = { i: 0 };
  while (at.i < tokens.length && !budget.truncated) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    if (el.name === "r") parseRun(el.inner, href, out, ctx, budget);
    else if (el.name === "del" || el.name === "movefrom") continue;
    else if (el.name === "hyperlink") {
      const rel = ctx.rels.get(el.attrs.id ?? "");
      const next = rel?.kind === "hyperlink" ? safeHref(rel.target) : href;
      parseInlines(el.inner, next, out, ctx, budget);
    } else if (el.inner.length) parseInlines(el.inner, href, out, ctx, budget);
  }
}

function readParagraphProps(tokens: Token[], ctx: DocxContext): Pick<DocxParagraph, "level" | "align" | "list"> {
  let styleId = "";
  let outline: number | undefined;
  let align: DocxParagraph["align"];
  let numId = "";
  let ilvl = 0;
  const at = { i: 0 };
  while (at.i < tokens.length) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    if (el.name === "pstyle") styleId = el.attrs.val ?? "";
    else if (el.name === "outlinelvl") {
      const n = Number(el.attrs.val);
      if (Number.isFinite(n)) outline = n;
    } else if (el.name === "jc") {
      const v = (el.attrs.val ?? "").toLowerCase();
      if (v === "center") align = "center";
      else if (v === "right" || v === "end") align = "right";
      else if (v === "both" || v === "justify") align = "justify";
    } else if (el.name === "numpr") {
      for (const child of elementsFromTokens(el.inner)) {
        if (child.name === "numid") numId = child.attrs.val ?? "";
        else if (child.name === "ilvl") ilvl = Number(child.attrs.val ?? 0) || 0;
      }
    }
  }
  let level = 0;
  if (outline !== undefined && outline >= 0 && outline <= 5) level = outline + 1;
  else if (styleId) level = ctx.styles.get(styleId.toLowerCase()) ?? headingFromName(styleId);
  const para: Pick<DocxParagraph, "level" | "align" | "list"> = { level };
  if (align) para.align = align;
  if (numId && numId !== "0") para.list = { kind: ctx.numbering.get(`${numId}:${ilvl}`) ?? "bullet", level: ilvl };
  return para;
}

function elementsFromTokens(tokens: Token[]): { name: string; attrs: Record<string, string> }[] {
  const at = { i: 0 };
  const out: { name: string; attrs: Record<string, string> }[] = [];
  while (at.i < tokens.length) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    out.push({ name: tok.name, attrs: tok.attrs });
    const el = readElement(tokens, at);
    if (!el) break;
  }
  return out;
}

function parseParagraph(tokens: Token[], ctx: DocxContext, budget: Budget): DocxParagraph {
  let props: Pick<DocxParagraph, "level" | "align" | "list"> = { level: 0 };
  const inlines: DocxInline[] = [];
  const at = { i: 0 };
  while (at.i < tokens.length && !budget.truncated) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    if (el.name === "ppr") props = readParagraphProps(el.inner, ctx);
    else if (el.name === "r") parseRun(el.inner, undefined, inlines, ctx, budget);
    else if (el.name === "del" || el.name === "movefrom") continue;
    else if (el.name === "hyperlink") {
      const rel = ctx.rels.get(el.attrs.id ?? "");
      const href = rel?.kind === "hyperlink" ? safeHref(rel.target) : undefined;
      parseInlines(el.inner, href, inlines, ctx, budget);
    } else if (el.inner.length) parseInlines(el.inner, undefined, inlines, ctx, budget);
  }
  return { kind: "p", ...props, inlines };
}

function parseTable(tokens: Token[], ctx: DocxContext, budget: Budget): DocxTable {
  const rows: DocxCell[][] = [];
  const at = { i: 0 };
  while (at.i < tokens.length && !budget.truncated && rows.length < MAX_DOCX_BLOCKS) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    if (el.name !== "tr") {
      if (el.inner.length) {
        const nested = parseTable(el.inner, ctx, budget);
        if (nested.rows.length) rows.push(...nested.rows);
      }
      continue;
    }
    const cells: DocxCell[] = [];
    const cellAt = { i: 0 };
    while (cellAt.i < el.inner.length && !budget.truncated) {
      const cellTok = el.inner[cellAt.i];
      if (cellTok.t !== "open" && cellTok.t !== "empty") {
        cellAt.i += 1;
        continue;
      }
      const cell = readElement(el.inner, cellAt);
      if (!cell) break;
      if (cell.name === "tc") cells.push({ blocks: parseBlocks(cell.inner, ctx, budget) });
    }
    if (cells.length) rows.push(cells);
  }
  return { kind: "table", rows };
}

/** Word wraps some drawings twice (a choice and a fallback). Show the first branch that has content. */
function firstAlternate(tokens: Token[], ctx: DocxContext, budget: Budget): DocxBlock[] {
  const at = { i: 0 };
  while (at.i < tokens.length && !budget.truncated) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const branch = readElement(tokens, at);
    if (!branch) break;
    if (branch.name !== "choice" && branch.name !== "fallback") continue;
    const nested = parseBlocks(branch.inner, ctx, budget);
    if (nested.length) return nested;
  }
  return [];
}

function parseBlocks(tokens: Token[], ctx: DocxContext, budget: Budget): DocxBlock[] {
  const blocks: DocxBlock[] = [];
  const at = { i: 0 };
  while (at.i < tokens.length && !budget.truncated && blocks.length < MAX_DOCX_BLOCKS) {
    const tok = tokens[at.i];
    if (tok.t !== "open" && tok.t !== "empty") {
      at.i += 1;
      continue;
    }
    const el = readElement(tokens, at);
    if (!el) break;
    if (el.name === "p") blocks.push(parseParagraph(el.inner, ctx, budget));
    else if (el.name === "tbl") blocks.push(parseTable(el.inner, ctx, budget));
    else if (el.name === "alternatecontent") blocks.push(...firstAlternate(el.inner, ctx, budget));
    else if (el.inner.length) blocks.push(...parseBlocks(el.inner, ctx, budget));
  }
  if (blocks.length >= MAX_DOCX_BLOCKS) budget.truncated = true;
  return blocks;
}

function bodyTokens(tokens: Token[]): Token[] {
  const at = { i: 0 };
  while (at.i < tokens.length) {
    const tok = tokens[at.i];
    if ((tok.t === "open" || tok.t === "empty") && tok.name === "body") {
      const el = readElement(tokens, at);
      return el?.inner ?? [];
    }
    if (tok.t === "open" || tok.t === "empty") {
      const el = readElement(tokens, at);
      if (!el) break;
      if (el.inner.length) {
        const nested = bodyTokens(el.inner);
        if (nested.length) return nested;
      }
    } else at.i += 1;
  }
  return tokens;
}

export function parseDocumentXml(xml: string, ctx: DocxContext): DocxDocument {
  const budget: Budget = { chars: 0, truncated: false };
  const blocks = parseBlocks(bodyTokens(tokenizeXml(xml)), ctx, budget);
  return { blocks, truncated: budget.truncated };
}

export function documentHasContent(doc: DocxDocument): boolean {
  const walk = (blocks: DocxBlock[]): boolean => {
    for (const block of blocks) {
      if (block.kind === "table") {
        if (block.rows.some((row) => row.some((cell) => walk(cell.blocks)))) return true;
      } else if (block.inlines.some((inline) => inline.type === "image" || inline.text.trim())) return true;
    }
    return false;
  };
  return walk(doc.blocks);
}
