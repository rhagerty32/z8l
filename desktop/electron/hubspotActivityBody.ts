/**
 * HubSpot activity body → Markdown (#140).
 *
 * Note/call/meeting/task bodies come back as HTML when they were written
 * in HubSpot's rich-text editor, and as Markdown/plain text when an API
 * integration (Grok Bot, Read.ai, …) wrote them. Flattening HTML to plain
 * text threw away headings, lists, bold and links, so the renderer only
 * ever saw a wall of text. This converts the safe formatting subset to
 * Markdown and leaves Markdown/plain bodies untouched; the renderer
 * parses the result into React nodes, so nothing here can inject markup.
 */

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

function safeHref(raw: string): string | null {
  const value = decodeEntities(raw).trim();
  if (!value || /[\u0000-\u0020]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!SAFE_PROTOCOLS.has(url.protocol) || url.username || url.password) return null;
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

function attr(tag: string, name: string): string {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
}

/** Escape characters that would re-parse as Markdown inside link labels. */
function escapeLabel(value: string): string {
  return value.replace(/([[\]])/g, "\\$1");
}

export function hubspotActivityBodyToMarkdown(raw: string): string {
  if (!raw) return "";
  if (!/<\/?[a-zA-Z][^>]*>/.test(raw)) {
    return decodeEntities(raw.replace(/\r\n?/g, "\n")).trim();
  }

  // Park pre/code contents so tag rewriting cannot mangle them.
  const parked: string[] = [];
  const park = (value: string) => `\u0000${parked.push(value) - 1}\u0000`;
  let text = raw.replace(/\r\n?/g, "\n");
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<(script|style|iframe|object|embed|form|svg|math|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, inner: string) =>
    park(`\n\n\`\`\`\n${decodeEntities(inner.replace(/<[^>]+>/g, "")).trim()}\n\`\`\`\n\n`),
  );
  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi, (_, inner: string) =>
    park(`\`${decodeEntities(inner.replace(/<[^>]+>/g, "")).trim()}\``),
  );

  // Links and images first, while their tags are intact.
  text = text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_, attrs: string, inner: string) => {
    const label = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    const href = safeHref(attr(attrs, "href"));
    if (!href) return label;
    if (!label || label === href) return href;
    return `[${escapeLabel(label)}](${href})`;
  });
  text = text.replace(/<img\b([^>]*)\/?>/gi, (_, attrs: string) => {
    const alt = decodeEntities(attr(attrs, "alt")).trim();
    const src = safeHref(attr(attrs, "src"));
    if (!alt) return "";
    return src ? `[${escapeLabel(alt)}](${src})` : alt;
  });

  // Inline emphasis. Repeat so simple nesting (<strong><em>…</em></strong>)
  // resolves inside-out.
  for (let pass = 0; pass < 3; pass += 1) {
    text = text
      .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_, _tag: string, inner: string) =>
        inner.trim() ? `**${inner.trim()}**` : inner,
      )
      .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_, _tag: string, inner: string) =>
        inner.trim() ? `*${inner.trim()}*` : inner,
      )
      .replace(/<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_, _tag: string, inner: string) =>
        inner.trim() ? `~~${inner.trim()}~~` : inner,
      );
  }

  // Lists: track ordered counters and nesting depth as tags stream by.
  const listStack: { ordered: boolean; count: number }[] = [];
  text = text.replace(/<\/?(ul|ol|li)\b[^>]*>/gi, (tag, name: string) => {
    const lower = name.toLowerCase();
    if (lower === "ul" || lower === "ol") {
      if (tag.startsWith("</")) {
        listStack.pop();
        return "\n";
      }
      listStack.push({ ordered: lower === "ol", count: 0 });
      return "\n";
    }
    if (tag.startsWith("</")) return "\n";
    const list = listStack[listStack.length - 1];
    const indent = "  ".repeat(Math.max(0, listStack.length - 1));
    if (list?.ordered) {
      list.count += 1;
      return `\n${indent}${list.count}. `;
    }
    return `\n${indent}- `;
  });

  // Block structure.
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>/gi, (_, level: string) => `\n\n${"#".repeat(Number(level))} `)
    .replace(/<\/h[1-6]\s*>/gi, "\n\n")
    .replace(/<hr\b[^>]*\/?>/gi, "\n\n---\n\n")
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote\s*>/gi, (_, inner: string) =>
      `\n\n${inner
        .replace(/<\/?(p|div)\b[^>]*>/gi, "\n")
        .split("\n")
        .map((line) => (line.trim() ? `> ${line.trim()}` : ">"))
        .join("\n")}\n\n`,
    )
    .replace(/<\/?(p|div|section|article|header|footer|main|figure|figcaption|table|thead|tbody|tr)\b[^>]*>/gi, "\n\n")
    .replace(/<\/?(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");

  text = decodeEntities(text)
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => parked[Number(index)] ?? "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .replace(/^\s+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // Leading spaces on list items carry nesting and survive cleanup.
  return text;
}
