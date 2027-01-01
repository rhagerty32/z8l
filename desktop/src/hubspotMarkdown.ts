/**
 * Small, safe Markdown reader for HubSpot activity bodies (#140).
 *
 * HubSpot notes arrive as a mix of real Markdown (Grok Bot / API notes),
 * HTML converted to Markdown in the main process, and plain text with
 * section labels. This parser produces a plain AST; the renderer turns it
 * into React nodes, so note HTML is never injected into the page. Links
 * are allowlisted to http(s)/mailto/tel and images degrade to links.
 */

export type MarkdownInline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong" | "em" | "strike"; children: MarkdownInline[] }
  | { kind: "link"; href: string; children: MarkdownInline[] }
  | { kind: "break" };

export type MarkdownListItem = {
  inlines: MarkdownInline[];
  checked: boolean | null;
  children: MarkdownBlock[];
};

export type MarkdownBlock =
  | { kind: "paragraph"; inlines: MarkdownInline[] }
  | { kind: "heading"; level: 1 | 2 | 3; inlines: MarkdownInline[] }
  | { kind: "list"; ordered: boolean; start: number; items: MarkdownListItem[] }
  | { kind: "quote"; blocks: MarkdownBlock[] }
  | { kind: "code"; text: string }
  | { kind: "table"; head: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | { kind: "rule" };

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

export function safeMarkdownHref(raw: string): string | null {
  const value = decodeEntities(raw).trim().replace(/^<|>$/g, "");
  if (!value || /[\u0000-\u0020]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!SAFE_PROTOCOLS.has(url.protocol)) return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => codePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function codePoint(value: number): string {
  return Number.isFinite(value) && value > 0 && value <= 0x10ffff
    ? String.fromCodePoint(value)
    : "";
}

/** Plain-text view of a Markdown fragment, for titles and previews. */
export function markdownPlainText(value: string): string {
  return decodeEntities(value)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/(^|[^\w*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/(^|[^\w_])_([^_\n]+)_/g, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

type ListMarker = {
  indent: number;
  ordered: boolean;
  start: number;
  checked: boolean | null;
  body: string;
};

function listMarker(line: string): ListMarker | null {
  const match = line.match(/^(\s*)(?:[-*+•]|\d{1,4}[.)])\s+(.*)$/);
  if (!match) return null;
  const indent = (match[1] ?? "").replace(/\t/g, "  ").length;
  const token = line.trimStart().match(/^(?:[-*+•]|\d{1,4}[.)])/)?.[0] ?? "-";
  const ordered = /^\d/.test(token);
  let body = match[2] ?? "";
  let checked: boolean | null = null;
  const task = body.match(/^\[([ xX])\]\s+(.*)$/);
  if (task) {
    checked = task[1].toLowerCase() === "x";
    body = task[2];
  }
  return {
    indent,
    ordered,
    start: ordered ? parseInt(token, 10) || 1 : 1,
    checked,
    body,
  };
}

function isTableSeparator(line: string): boolean {
  const cells = line.trim().replace(/^\||\|$/g, "").split("|");
  return cells.length > 1 && cells.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell));
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function headingLevel(marks: number): 1 | 2 | 3 {
  return marks <= 1 ? 1 : marks === 2 ? 2 : 3;
}

/**
 * A short standalone line that reads as a section label in a plain-text
 * note ("Done since Dec 23", "Spot owes", "Ask EPGS", "Summary"). Metadata
 * lines ("Date: …", "Attendees: …") and sentences are excluded.
 */
function looksLikeSectionLabel(line: string): boolean {
  const text = markdownPlainText(line);
  if (!text || text.length > 56) return false;
  if (/[:;.!?…]$/.test(text) || text.includes(":")) return false;
  if (/https?:|@/.test(text)) return false;
  const words = text.split(/\s+/);
  if (words.length > 6) return false;
  // Title-ish: most words capitalised, or a single capitalised word.
  const capitalised = words.filter((word) => /^[A-Z0-9]/.test(word)).length;
  return capitalised >= Math.ceil(words.length / 2);
}

export function parseHubSpotMarkdown(raw: string, options?: { dropTitle?: string }): MarkdownBlock[] {
  const text = raw.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  const blocks = parseBlocks(text.split("\n"), 0);
  const drop = options?.dropTitle ? markdownPlainText(options.dropTitle).toLowerCase() : "";
  if (drop && blocks.length > 1) {
    const first = blocks[0];
    if (first.kind === "paragraph" || first.kind === "heading") {
      const firstText = markdownPlainText(inlineText(first.inlines)).toLowerCase();
      const withoutPrefix = firstText.replace(/^(prep|meeting)\s*:\s*/, "");
      if (firstText === drop || withoutPrefix === drop) blocks.shift();
    }
  }
  return blocks;
}

function inlineText(inlines: MarkdownInline[]): string {
  return inlines
    .map((node) => {
      if (node.kind === "text" || node.kind === "code") return node.text;
      if (node.kind === "break") return " ";
      return inlineText(node.children);
    })
    .join("");
}

function startsBlock(line: string, next: string | undefined): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^(```|~~~)/.test(trimmed)) return true;
  if (/^#{1,6}\s+\S/.test(trimmed)) return true;
  if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (listMarker(line)) return true;
  if (next !== undefined && trimmed.includes("|") && isTableSeparator(next)) return true;
  return false;
}

function parseBlocks(lines: string[], depth: number): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  let afterBlank = false;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (!trimmed) {
      afterBlank = true;
      index += 1;
      continue;
    }
    const separated = afterBlank;
    afterBlank = false;

    const fence = trimmed.match(/^(```|~~~)/);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith(marker)) {
        body.push(lines[index] ?? "");
        index += 1;
      }
      index += 1; // closing fence (or EOF)
      blocks.push({ kind: "code", text: body.join("\n").replace(/\n+$/, "") });
      continue;
    }

    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      blocks.push({ kind: "rule" });
      index += 1;
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      blocks.push({
        kind: "heading",
        level: headingLevel(heading[1].length),
        inlines: parseInline(heading[2]),
      });
      index += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quoted: string[] = [];
      while (index < lines.length) {
        const next = (lines[index] ?? "").trim();
        if (!/^>\s?/.test(next)) break;
        quoted.push(next.replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", blocks: parseBlocks(quoted, depth + 1) });
      continue;
    }

    if (trimmed.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1] ?? "")) {
      const head = tableCells(line).map((cell) => parseInline(cell));
      index += 2;
      const rows: MarkdownInline[][][] = [];
      while (index < lines.length && (lines[index] ?? "").includes("|") && (lines[index] ?? "").trim()) {
        rows.push(tableCells(lines[index] ?? "").map((cell) => parseInline(cell)));
        index += 1;
      }
      blocks.push({ kind: "table", head, rows });
      continue;
    }

    if (listMarker(line)) {
      const [list, consumed] = parseList(lines, index, depth);
      blocks.push(list);
      index = consumed;
      continue;
    }

    // A section label on its own line after a blank line heads the prose
    // or list under it ("Done since Dec 23" + a sentence), instead of
    // gluing onto that prose as its first line. A lowercase next line is
    // a wrapped sentence, not a section, so it stays prose.
    if (
      separated &&
      depth === 0 &&
      blocks.length > 0 &&
      looksLikeSectionLabel(trimmed) &&
      /^[A-Z0-9]/.test((lines[index + 1] ?? "").trim())
    ) {
      blocks.push({ kind: "heading", level: 3, inlines: parseInline(trimmed) });
      index += 1;
      continue;
    }

    // Paragraph: gather until a blank line or another block starts. A
    // setext underline turns a one-line paragraph into a heading.
    const paragraph: string[] = [line.trim()];
    index += 1;
    if (index < lines.length && /^(=+|-+)$/.test((lines[index] ?? "").trim()) && paragraph.length === 1) {
      const level = (lines[index] ?? "").trim().startsWith("=") ? 1 : 2;
      blocks.push({ kind: "heading", level: headingLevel(level), inlines: parseInline(paragraph[0]) });
      index += 1;
      continue;
    }
    while (index < lines.length) {
      const next = lines[index] ?? "";
      if (!next.trim()) break;
      if (startsBlock(next, lines[index + 1])) break;
      // A section label after prose starts its own block so it can be
      // promoted below instead of gluing onto the previous paragraph.
      if (looksLikeSectionLabel(next) && paragraph.length > 0 && depth === 0) break;
      paragraph.push(next.trim());
      index += 1;
    }

    if (paragraph.length === 1) {
      const inlines = parseInline(paragraph[0]);
      const soleStrong =
        inlines.length === 1 && inlines[0].kind === "strong" ? inlines[0].children : null;
      if (soleStrong && markdownPlainText(paragraph[0]).length <= 72) {
        blocks.push({ kind: "heading", level: 3, inlines: soleStrong });
        continue;
      }
      if (depth === 0 && blocks.length > 0 && looksLikeSectionLabel(paragraph[0])) {
        blocks.push({ kind: "heading", level: 3, inlines });
        continue;
      }
    }

    const inlines: MarkdownInline[] = [];
    paragraph.forEach((part, partIndex) => {
      if (partIndex > 0) inlines.push({ kind: "break" });
      inlines.push(...parseInline(part));
    });
    blocks.push({ kind: "paragraph", inlines });
  }

  return blocks;
}

function parseList(
  lines: string[],
  startIndex: number,
  depth: number,
): [MarkdownBlock, number] {
  const first = listMarker(lines[startIndex] ?? "")!;
  const baseIndent = first.indent;
  const items: MarkdownListItem[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const marker = listMarker(lines[index] ?? "");
    if (!marker || marker.indent !== baseIndent || marker.ordered !== first.ordered) break;
    const itemLines = [marker.body];
    index += 1;
    // Continuation and nested lines belong to this item until the next
    // sibling marker or a blank line followed by unindented prose.
    while (index < lines.length) {
      const next = lines[index] ?? "";
      const nextMarker = listMarker(next);
      if (nextMarker && nextMarker.indent === baseIndent && nextMarker.ordered === first.ordered) break;
      if (!next.trim()) {
        const after = lines[index + 1] ?? "";
        const afterMarker = listMarker(after);
        if (afterMarker && afterMarker.indent > baseIndent) {
          itemLines.push("");
          index += 1;
          continue;
        }
        break;
      }
      const indent = next.match(/^\s*/)?.[0].replace(/\t/g, "  ").length ?? 0;
      if (indent <= baseIndent && !nextMarker) break;
      itemLines.push(next.slice(Math.min(next.length, baseIndent + 2)));
      index += 1;
    }
    const nestedStart = itemLines.findIndex((entry, entryIndex) => entryIndex > 0 && listMarker(entry));
    const headLines = nestedStart === -1 ? itemLines : itemLines.slice(0, nestedStart);
    const nestedLines = nestedStart === -1 ? [] : itemLines.slice(nestedStart);
    const inlines: MarkdownInline[] = [];
    headLines.forEach((part, partIndex) => {
      if (!part.trim()) return;
      if (inlines.length) inlines.push({ kind: "break" });
      inlines.push(...parseInline(part.trim()));
      void partIndex;
    });
    items.push({
      inlines,
      checked: marker.checked,
      children: nestedLines.length && depth < 4 ? parseBlocks(nestedLines, depth + 1) : [],
    });
    // Skip one blank separator between items of the same list.
    if (index < lines.length && !(lines[index] ?? "").trim()) {
      const after = listMarker(lines[index + 1] ?? "");
      if (after && after.indent === baseIndent && after.ordered === first.ordered) index += 1;
    }
  }

  return [{ kind: "list", ordered: first.ordered, start: first.start, items }, index];
}

const INLINE_LINK = /!?\[([^\]]*)\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^"']*["'])?\s*\)/y;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/y;
const BARE_URL = /https?:\/\/[^\s<>"')\]]+/y;
const BARE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/y;

export function parseInline(text: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let index = 0;
  let buffer = "";
  const flush = () => {
    if (buffer) out.push({ kind: "text", text: decodeEntities(buffer) });
    buffer = "";
  };

  while (index < text.length) {
    const char = text[index];

    if (char === "\\" && index + 1 < text.length && /[\\`*_{}[\]()#+\-.!|~<>]/.test(text[index + 1])) {
      buffer += text[index + 1];
      index += 2;
      continue;
    }

    if (char === "`") {
      const ticks = text.slice(index).match(/^`+/)?.[0] ?? "`";
      const close = text.indexOf(ticks, index + ticks.length);
      if (close > index + ticks.length) {
        flush();
        out.push({
          kind: "code",
          text: decodeEntities(text.slice(index + ticks.length, close).trim()),
        });
        index = close + ticks.length;
        continue;
      }
    }

    if (char === "[" || (char === "!" && text[index + 1] === "[")) {
      INLINE_LINK.lastIndex = index;
      const match = INLINE_LINK.exec(text);
      if (match) {
        const href = safeMarkdownHref(match[2]);
        const label = match[1] || match[2];
        flush();
        if (href) {
          out.push({ kind: "link", href, children: parseInline(label) });
        } else {
          out.push(...parseInline(label));
        }
        index = INLINE_LINK.lastIndex;
        continue;
      }
    }

    if (char === "<") {
      AUTOLINK.lastIndex = index;
      const match = AUTOLINK.exec(text);
      if (match) {
        const href = safeMarkdownHref(match[1]);
        if (href) {
          flush();
          out.push({
            kind: "link",
            href,
            children: [{ kind: "text", text: match[1].replace(/^mailto:/, "") }],
          });
          index = AUTOLINK.lastIndex;
          continue;
        }
      }
      // Raw HTML in a note is shown as text, never rendered.
      buffer += char;
      index += 1;
      continue;
    }

    const styled = styledRun(text, index);
    if (styled) {
      flush();
      out.push({ kind: styled.kind, children: parseInline(styled.inner) });
      index = styled.end;
      continue;
    }

    if ((char === "h" && text.startsWith("http", index)) || char === "w") {
      BARE_URL.lastIndex = index;
      const match = BARE_URL.exec(text);
      if (match && (index === 0 || /[\s(]/.test(text[index - 1]))) {
        const raw = match[0].replace(/[.,;:!?]+$/, "");
        const href = safeMarkdownHref(raw);
        if (href) {
          flush();
          out.push({ kind: "link", href, children: [{ kind: "text", text: raw }] });
          index += raw.length;
          continue;
        }
      }
    }

    if (/[A-Za-z0-9._%+-]/.test(char) && (index === 0 || /[\s(]/.test(text[index - 1]))) {
      BARE_EMAIL.lastIndex = index;
      const match = BARE_EMAIL.exec(text);
      if (match) {
        const href = safeMarkdownHref(`mailto:${match[0]}`);
        if (href) {
          flush();
          out.push({ kind: "link", href, children: [{ kind: "text", text: match[0] }] });
          index += match[0].length;
          continue;
        }
      }
    }

    buffer += char;
    index += 1;
  }
  flush();
  return out;
}

function styledRun(
  text: string,
  start: number,
): { kind: "strong" | "em" | "strike"; inner: string; end: number } | null {
  const candidates: [string, "strong" | "em" | "strike"][] = [
    ["***", "strong"],
    ["___", "strong"],
    ["**", "strong"],
    ["__", "strong"],
    ["~~", "strike"],
    ["*", "em"],
    ["_", "em"],
  ];
  for (const [marker, kind] of candidates) {
    if (!text.startsWith(marker, start)) continue;
    if (marker.startsWith("_") && start > 0 && /[\p{L}\p{N}]/u.test(text[start - 1])) continue;
    const innerStart = start + marker.length;
    if (innerStart >= text.length || /\s/.test(text[innerStart])) continue;
    let close = text.indexOf(marker, innerStart);
    while (close !== -1) {
      const inner = text.slice(innerStart, close);
      const after = text[close + marker.length] ?? "";
      if (
        inner &&
        !/\s$/.test(inner) &&
        !(marker.startsWith("_") && /[\p{L}\p{N}]/u.test(after))
      ) {
        return { kind, inner, end: close + marker.length };
      }
      close = text.indexOf(marker, close + 1);
    }
  }
  return null;
}
