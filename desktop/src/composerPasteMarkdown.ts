/** Port of `ComposerPasteMarkdown` + `MailComposeHTML` wrap styles. */

export type MailTextBlock = "body" | "h1" | "h2" | "h3" | "quote" | "pre";

const CODE_STYLE =
  "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.9em";
const PRE_STYLE =
  "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;background:#f1f3f4;padding:8px;white-space:pre-wrap;margin:0 0 8px";
const H1_STYLE = "margin:0 0 8px;font-size:22px";
const H2_STYLE = "margin:0 0 8px;font-size:18px";
const H3_STYLE = "margin:0 0 8px;font-size:16px";
const QUOTE_STYLE = "margin:0 0 8px 0;border-left:2px solid #ccc;padding-left:12px";

type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "bold" | "italic" | "strike"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] };

type Block =
  | { kind: "body" | "h1" | "h2" | "h3" | "pre"; inner: string }
  | { kind: "quote"; inner: string };

export function normalizeMarkdown(raw: string): string {
  return raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function looksLikeHtmlMarkup(value: string): boolean {
  return /<\/?[a-zA-Z][^>]*>/.test(value);
}

export function looksLikeMarkdown(raw: string): boolean {
  const text = normalizeMarkdown(raw);
  const trimmed = text.trim();
  if (trimmed.length < 4) return false;
  if (looksLikeHtmlMarkup(trimmed)) return false;

  let score = 0;
  if (text.includes("```")) score += 3;
  if (/\[[^\[\]]+\]\([^)\s]+\)/.test(trimmed)) score += 2;
  if (/!\[[^\]]*\]\([^)\s]+\)/.test(trimmed)) score += 2;
  if (/(\*\*[^*\n]{1,400}\*\*|__[^_\n]{1,400}__)/.test(trimmed)) score += 1;
  if (/(\*[^*\n]{1,400}\*|_[^_\n]{1,400}_)/.test(trimmed)) score += 1;
  if (/`[^`\n]+`/.test(trimmed)) score += 1;
  if (/~~[^~\n]{1,400}~~/.test(trimmed)) score += 1;

  let headings = 0;
  let lists = 0;
  let quotes = 0;
  for (const line of text.split("\n")) {
    const trimmedLine = line.trim();
    if (/^#{1,6}\s+\S/.test(trimmedLine)) headings += 1;
    if (/^>\s?/.test(trimmedLine) && trimmedLine !== ">") quotes += 1;
    if (/^([-*+]|\d+[.)])\s+\S/.test(trimmedLine)) lists += 1;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmedLine)) score += 1;
  }
  if (headings > 0) score += 2;
  if (lists >= 2) score += 2;
  else if (lists === 1) score += 1;
  if (quotes > 0) score += 1;
  return score >= 2;
}

export function markdownToHtml(raw: string): string {
  const inner = blocksToHtml(parseBlocks(normalizeMarkdown(raw)));
  return inner ? `<div dir="ltr">${inner}</div>` : "";
}

function parseBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const result: Block[] = [];
  let index = 0;

  const pushBodyBreak = () => {
    if (result.length > 0) result.push({ kind: "body", inner: "" });
  };

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      index += 1;
      const body: string[] = [];
      while (index < lines.length) {
        if ((lines[index] ?? "").trim().startsWith("```")) {
          index += 1;
          break;
        }
        body.push(lines[index] ?? "");
        index += 1;
      }
      result.push({ kind: "pre", inner: encodePre(body.join("\n")) });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      result.push({ kind: "body", inner: "" });
      index += 1;
      continue;
    }

    const heading = headingFrom(trimmed);
    if (heading) {
      result.push({
        kind: heading.block,
        inner: renderInlines(parseInline(heading.text), heading.block),
      });
      index += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoted: string[] = [];
      while (index < lines.length) {
        const next = (lines[index] ?? "").trim();
        if (!next.startsWith(">")) break;
        let innerLine = next.slice(1);
        if (innerLine.startsWith(" ")) innerLine = innerLine.slice(1);
        quoted.push(innerLine);
        index += 1;
      }
      const nested = blocksToHtml(parseBlocks(quoted.join("\n")));
      result.push({ kind: "quote", inner: nested || "<br>" });
      continue;
    }

    if (listMarker(trimmed)) {
      while (index < lines.length) {
        const next = (lines[index] ?? "").trim();
        const marker = listMarker(next);
        if (!marker) break;
        result.push({
          kind: "body",
          inner: renderInlines(parseInline(marker.prefix + marker.body), "body"),
        });
        index += 1;
      }
      continue;
    }

    if (trimmed === "") {
      pushBodyBreak();
      index += 1;
      continue;
    }

    let paragraph = line;
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? "";
      const nextTrim = next.trim();
      if (nextTrim === "") break;
      if (nextTrim.startsWith("```")) break;
      if (headingFrom(nextTrim)) break;
      if (nextTrim.startsWith(">")) break;
      if (listMarker(nextTrim)) break;
      paragraph += "\n" + next;
      index += 1;
    }
    result.push({
      kind: "body",
      inner: renderInlines(parseInline(paragraph), "body"),
    });
  }

  return result;
}

function headingFrom(line: string): { block: "h1" | "h2" | "h3"; text: string } | null {
  const match = line.match(/^(#{1,6})\s+/);
  if (!match) return null;
  const marks = (match[1] ?? "").length;
  const text = line.slice(match[0].length).trim();
  if (!text) return null;
  const block = marks === 1 ? "h1" : marks === 2 ? "h2" : "h3";
  return { block, text };
}

function listMarker(line: string): { prefix: string; body: string } | null {
  const bullet = line.match(/^[-*+]\s+/);
  if (bullet) return { prefix: "• ", body: line.slice(bullet[0].length) };
  const numbered = line.match(/^(\d+)[.)]\s+/);
  if (numbered) {
    const number = (numbered[1] ?? "").replace(/\D/g, "") || numbered[1];
    return { prefix: `${number}. `, body: line.slice(numbered[0].length) };
  }
  return null;
}

function blocksToHtml(blocks: Block[]): string {
  const out: string[] = [];
  let bodyLines: string[] = [];

  const flushBody = () => {
    if (bodyLines.length === 0) return;
    const inner = bodyLines.join("<br>");
    out.push(`<div>${inner === "" ? "<br>" : inner}</div>`);
    bodyLines = [];
  };

  for (const block of blocks) {
    if (block.kind === "body") {
      bodyLines.push(block.inner);
      continue;
    }
    flushBody();
    out.push(wrapBlock(block.inner || "<br>", block.kind));
  }
  flushBody();
  return out.join("");
}

function wrapBlock(inner: string, block: Exclude<MailTextBlock, "body"> | "quote" | "pre"): string {
  switch (block) {
    case "h1":
      return `<h1 style="${H1_STYLE}">${inner}</h1>`;
    case "h2":
      return `<h2 style="${H2_STYLE}">${inner}</h2>`;
    case "h3":
      return `<h3 style="${H3_STYLE}">${inner}</h3>`;
    case "quote":
      return `<blockquote style="${QUOTE_STYLE}">${inner}</blockquote>`;
    case "pre":
      return `<pre style="${PRE_STYLE}">${inner}</pre>`;
    default:
      return `<div>${inner || "<br>"}</div>`;
  }
}

function encodePre(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br>");
}

type InlineStyle = "bold" | "italic" | "boldItalic" | "strike";

function parseInline(text: string): Inline[] {
  const result: Inline[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === "`") {
      const search = index + 1;
      const close = text.indexOf("`", search);
      if (close > search) {
        result.push({ kind: "code", text: text.slice(search, close) });
        index = close + 1;
        continue;
      }
    }
    if (text.startsWith("![", index)) {
      const close = closingLink(text, index);
      if (close) {
        result.push({ kind: "text", text: close.label });
        index = close.end;
        continue;
      }
    }
    if (text[index] === "[") {
      const close = closingLink(text, index);
      if (close) {
        result.push({
          kind: "link",
          href: close.url,
          children: parseInline(close.label),
        });
        index = close.end;
        continue;
      }
    }
    const styled = styledRun(text, index);
    if (styled) {
      const children = parseInline(styled.inner);
      if (styled.style === "boldItalic") {
        result.push({ kind: "italic", children: [{ kind: "bold", children }] });
      } else if (styled.style === "bold") {
        result.push({ kind: "bold", children });
      } else if (styled.style === "italic") {
        result.push({ kind: "italic", children });
      } else {
        result.push({ kind: "strike", children });
      }
      index = styled.end;
      continue;
    }
    const next = nextMarkup(text, index);
    result.push({ kind: "text", text: text.slice(index, next) });
    index = next;
  }
  return mergeText(result);
}

function mergeText(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.kind === "text" && last?.kind === "text") {
      last.text += node.text;
    } else {
      out.push(node);
    }
  }
  return out;
}

function closingLink(
  text: string,
  start: number,
): { label: string; url: string; end: number } | null {
  let index = start;
  if (text[index] === "!") index += 1;
  if (text[index] !== "[") return null;
  const labelStart = index + 1;
  const labelEnd = text.indexOf("]", labelStart);
  if (labelEnd < 0) return null;
  if (text[labelEnd + 1] !== "(") return null;
  const urlStart = labelEnd + 2;
  const urlEnd = text.indexOf(")", urlStart);
  if (urlEnd < 0) return null;
  const label = text.slice(labelStart, labelEnd);
  const url = text.slice(urlStart, urlEnd);
  if (!url) return null;
  return { label, url, end: urlEnd + 1 };
}

function styledRun(
  text: string,
  start: number,
): { inner: string; style: InlineStyle; end: number } | null {
  const rest = text.slice(start);
  const candidates: [string, InlineStyle][] = [
    ["***", "boldItalic"],
    ["___", "boldItalic"],
    ["**", "bold"],
    ["__", "bold"],
    ["~~", "strike"],
    ["*", "italic"],
    ["_", "italic"],
  ];
  for (const [marker, style] of candidates) {
    if (!rest.startsWith(marker)) continue;
    if (marker === "_" && start > 0) {
      const previous = text[start - 1] ?? "";
      if (isWordChar(previous)) continue;
    }
    const innerStart = start + marker.length;
    if (innerStart >= text.length) continue;
    const close = firstUnescaped(marker, text, innerStart);
    if (close == null || close === innerStart) continue;
    if (marker === "_" && close < text.length) {
      const after = close + marker.length;
      if (after < text.length && isWordChar(text[after] ?? "")) continue;
    }
    const inner = text.slice(innerStart, close);
    if (inner.includes("\n")) continue;
    return { inner, style, end: close + marker.length };
  }
  return null;
}

function firstUnescaped(marker: string, text: string, from: number): number | null {
  let index = from;
  while (index < text.length) {
    if (text[index] === "`") {
      const close = text.indexOf("`", index + 1);
      if (close >= 0) {
        index = close + 1;
        continue;
      }
    }
    if (text.startsWith(marker, index)) return index;
    index += 1;
  }
  return null;
}

function nextMarkup(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length) {
    const character = text[index] ?? "";
    if (character === "`" || character === "[" || character === "*" || character === "_" || character === "~") {
      return index;
    }
    if (character === "!" && text[index + 1] === "[") return index;
    index += 1;
  }
  return text.length;
}

function isWordChar(value: string): boolean {
  return /\p{L}|\p{N}/u.test(value);
}

function renderInlines(nodes: Inline[], block: MailTextBlock): string {
  const heading = block === "h1" || block === "h2" || block === "h3";
  return nodes
    .map((node) => {
      if (node.kind === "text") return encodeRunText(node.text);
      if (node.kind === "code") {
        const inner = escapeHtml(node.text);
        if (block === "pre") return inner;
        return `<code style="${CODE_STYLE}">${inner}</code>`;
      }
      if (node.kind === "link") {
        const inner = renderInlines(node.children, block);
        const href = escapeAttr(node.href);
        return href ? `<a href="${href}">${inner}</a>` : inner;
      }
      const inner = renderInlines(node.children, block);
      if (node.kind === "bold") return heading ? inner : `<b>${inner}</b>`;
      if (node.kind === "italic") return `<i>${inner}</i>`;
      return `<s>${inner}</s>`;
    })
    .join("");
}

function encodeRunText(raw: string): string {
  const pieces = raw.split("\n");
  return pieces
    .map((piece, index) => {
      const inner = escapeHtml(piece);
      if (inner === "") return index < pieces.length - 1 ? "<br>" : "";
      return index < pieces.length - 1 ? `${inner}<br>` : inner;
    })
    .join("");
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
