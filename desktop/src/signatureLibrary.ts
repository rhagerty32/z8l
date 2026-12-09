// Signatures v2: several named signatures, picked per account for new messages and for replies.
// Pure model (no DOM, no storage) so it runs under node --test. signatureStore.ts owns persistence.
import {
  compileBlock,
  FONT_CSS,
  isBlank as legacyIsBlank,
  isPlaceholder as legacyIsPlaceholder,
  looksLikeHTML,
  quoteStart,
  WRAPPER_CLASS,
  WRAPPER_ID,
  wrapPlain,
  type MailSignature,
  type SignatureBlock as LegacyBlock,
  type SignatureFont,
} from "./mailSignature.ts";

export type SigBlockType =
  | "name"
  | "title"
  | "company"
  | "phone"
  | "email"
  | "link"
  | "image"
  | "divider"
  | "text"
  | "html";

export type SigBlock = {
  id: string;
  type: SigBlockType;
  /** Text, phone number, email address, URL (link), or raw markup (html). */
  value: string;
  /** Link label, or image alt text. */
  label: string;
  /** Joins this block to the line above it ("Same line as …"). */
  sameLine: boolean;
  /** mailto: / tel: link for email and phone. */
  linked: boolean;
  imageData: string;
  imageWidth: number;
  /** Logo sits beside the rest of the signature. Only honoured on the first block. */
  beside: boolean;
};

export type Signature = {
  id: string;
  name: string;
  blocks: SigBlock[];
  font: SignatureFont;
  fontSize: number;
  textColor: string;
  accentHex: string;
};

export type SigAssignment = { newMessages: string | null; replies: string | null };

export type SignatureLibrary = {
  version: 2;
  signatures: Signature[];
  /** Per account email (lower case). */
  byAccount: Record<string, SigAssignment>;
  /** Used by any account without its own row, such as one that signs in later. */
  fallback: SigAssignment;
  /** Put the signature above quoted text in replies and forwards. */
  aboveQuote: boolean;
};

export type SigPerson = {
  name?: string;
  email?: string;
  title?: string;
  company?: string;
  phone?: string;
  website?: string;
};

export type SigTemplate = "simple" | "logo" | "oneLine";

export const DEFAULT_ACCENT = "#3D7A59";
export const DEFAULT_TEXT = "#222222";
export const SECONDARY = "#5F6368";
export const SEPARATOR = " · ";

export const BLOCK_TYPES: SigBlockType[] = [
  "name",
  "title",
  "company",
  "phone",
  "email",
  "link",
  "image",
  "divider",
  "text",
];

export const BLOCK_LABEL: Record<SigBlockType, string> = {
  name: "Name",
  title: "Title",
  company: "Company",
  phone: "Phone",
  email: "Email",
  link: "Link",
  image: "Logo or image",
  divider: "Divider",
  text: "Custom text",
  html: "Custom HTML",
};

/** Short kind label in a block row. */
export const BLOCK_KIND: Record<SigBlockType, string> = {
  ...BLOCK_LABEL,
  image: "Logo",
  text: "Text",
  html: "HTML",
};

export const FIELD_LABEL: Record<SigBlockType, string> = {
  name: "Name",
  title: "Title",
  company: "Company",
  phone: "Phone number",
  email: "Email address",
  link: "URL",
  image: "Alt text",
  divider: "",
  text: "Text",
  html: "HTML",
};

export const FONTS: SignatureFont[] = ["arial", "helvetica", "verdana", "tahoma", "trebuchet", "georgia", "times", "palatino", "courier", "lucida"];
export const SIZES = [11, 12, 13, 14, 15, 16];

export function sigId(): string {
  return crypto.randomUUID();
}

export function makeBlock(type: SigBlockType, patch: Partial<SigBlock> = {}): SigBlock {
  return {
    id: sigId(),
    type,
    value: "",
    label: "",
    sameLine: false,
    linked: type === "email",
    imageData: "",
    imageWidth: 40,
    beside: false,
    ...patch,
  };
}

export function emptyLibrary(): SignatureLibrary {
  return {
    version: 2,
    signatures: [],
    byAccount: {},
    fallback: { newMessages: null, replies: null },
    aboveQuote: true,
  };
}

export function newSignature(name: string, blocks: SigBlock[] = []): Signature {
  return {
    id: sigId(),
    name,
    blocks,
    font: "arial",
    fontSize: 13,
    textColor: DEFAULT_TEXT,
    accentHex: DEFAULT_ACCENT,
  };
}

function hostOf(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
}

/** Name, Email and, when Google has them, Title, Company and Phone. */
export function blocksFromAccount(person: SigPerson): SigBlock[] {
  const blocks = [makeBlock("name", { value: person.name ?? "" })];
  if (person.title) blocks.push(makeBlock("title", { value: person.title }));
  if (person.company) blocks.push(makeBlock("company", { value: person.company, sameLine: Boolean(person.title) }));
  if (person.phone) blocks.push(makeBlock("phone", { value: formatPhone(person.phone) }));
  blocks.push(makeBlock("email", { value: person.email ?? "", sameLine: Boolean(person.phone) }));
  if (person.website) blocks.push(makeBlock("link", { value: person.website, label: hostOf(person.website) }));
  return blocks;
}

export const TEMPLATE_META: Record<SigTemplate, { title: string; detail: string; name: string }> = {
  simple: { title: "Simple", detail: "Name, title, contact", name: "Simple" },
  logo: { title: "With logo", detail: "Logo beside your details", name: "With logo" },
  oneLine: { title: "One line", detail: "Short, good for replies", name: "Short" },
};

export function templateBlocks(template: SigTemplate, person: SigPerson): SigBlock[] {
  const name = person.name ?? "";
  const email = person.email ?? "";
  switch (template) {
    case "simple":
      return [
        makeBlock("name", { value: name }),
        makeBlock("title", { value: person.title ?? "" }),
        makeBlock("company", { value: person.company ?? "", sameLine: true }),
        makeBlock("divider"),
        makeBlock("phone", { value: person.phone ? formatPhone(person.phone) : "" }),
        makeBlock("email", { value: email, sameLine: true }),
        ...(person.website ? [makeBlock("link", { value: person.website, label: hostOf(person.website) })] : []),
      ];
    case "logo":
      return [
        makeBlock("image", { beside: true, imageWidth: 40 }),
        makeBlock("name", { value: name }),
        makeBlock("title", { value: person.title ?? "" }),
        makeBlock("company", { value: person.company ?? "", sameLine: true }),
        makeBlock("phone", { value: person.phone ? formatPhone(person.phone) : "" }),
      ];
    case "oneLine":
      return [
        makeBlock("name", { value: name }),
        makeBlock("company", { value: person.company ?? "", sameLine: true }),
        makeBlock("email", { value: email }),
      ];
  }
}

/** US numbers read as (801) 555-0142. Anything else is left as typed. */
export function formatPhone(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (/^[\d\s().+-]+$/.test(trimmed)) {
    const local = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    if (local.length === 10) return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }
  return trimmed;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function unescapeHtml(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  const first = parts[0]![0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? "") : "";
  return (first + last).toUpperCase();
}

function companyInitials(sig: Signature): string {
  const company = sig.blocks.find((b) => b.type === "company" && b.value.trim());
  const name = sig.blocks.find((b) => b.type === "name" && b.value.trim());
  return initialsOf(company?.value ?? name?.value ?? "") || "·";
}

function hrefFor(block: SigBlock): string {
  const raw = block.value.trim();
  if (block.type === "email") return `mailto:${raw}`;
  if (block.type === "phone") return `tel:${raw.replace(/[^\d+]/g, "")}`;
  return /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
}

function hasContent(block: SigBlock): boolean {
  if (block.type === "divider" || block.type === "image") return true;
  return block.value.trim().length > 0;
}

/** Visible blocks grouped into lines: a block plus the blocks joined to it with "Same line". */
export function linesOf(blocks: SigBlock[]): SigBlock[][] {
  const lines: SigBlock[][] = [];
  for (const block of blocks) {
    if (!hasContent(block)) continue;
    const joinable = block.sameLine && block.type !== "divider" && block.type !== "image" && block.type !== "html";
    const prev = lines[lines.length - 1];
    const prevJoinable = prev && !prev.some((b) => b.type === "divider" || b.type === "image" || b.type === "html");
    if (joinable && prev && prevJoinable) prev.push(block);
    else lines.push([block]);
  }
  return lines;
}

function imagePiece(block: SigBlock, sig: Signature): string {
  const width = Math.max(16, Math.min(600, Math.round(block.imageWidth || 40)));
  if (block.imageData.trim()) {
    return `<img src="${escapeHtml(block.imageData.trim())}" width="${width}" alt="${escapeHtml(block.label)}" style="display:block;border:0;width:${width}px;height:auto">`;
  }
  const size = Math.round(width * 0.35);
  return `<table cellpadding="0" cellspacing="0" border="0"><tr><td width="${width}" height="${width}" align="center" style="width:${width}px;height:${width}px;background:${escapeHtml(sig.accentHex)};color:#ffffff;font-weight:bold;font-size:${size}px;border-radius:4px">${escapeHtml(companyInitials(sig))}</td></tr></table>`;
}

function piece(block: SigBlock, sig: Signature): string {
  const text = escapeHtml(block.value.trim());
  switch (block.type) {
    case "name":
      return `<b style="font-size:${sig.fontSize + 1}px;color:${escapeHtml(sig.textColor)}">${text}</b>`;
    case "email":
    case "phone":
      return block.linked
        ? `<a href="${escapeHtml(hrefFor(block))}" style="color:${SECONDARY};text-decoration:none">${text}</a>`
        : text;
    case "link":
      return `<a href="${escapeHtml(hrefFor(block))}" style="color:${escapeHtml(sig.accentHex)};text-decoration:none">${escapeHtml(block.label.trim() || hostOf(block.value.trim()))}</a>`;
    case "text":
      return `<span style="color:${escapeHtml(sig.textColor)}">${text.replace(/\r?\n/g, "<br>")}</span>`;
    default:
      return text;
  }
}

/** One `<tr>` for a line. `mark` adds the preview-only hooks. */
export function compileLine(line: SigBlock[], sig: Signature, mark = false): string {
  const first = line[0]!;
  if (first.type === "html") {
    const raw = first.value.trim();
    const row = /^<tr[\s>]/i.test(raw) ? raw : `<tr><td>${raw}</td></tr>`;
    return mark ? row.replace(/^<tr/i, `<tr data-sg-line="${first.id}" data-sg-block="${first.id}"`) : row;
  }
  if (first.type === "divider") {
    const inner = `<div style="width:24px;height:2px;background:${escapeHtml(sig.accentHex)}"></div>`;
    return mark
      ? `<tr data-sg-line="${first.id}"><td style="padding:6px 0"><span class="sg-hl sg-hl-rule" data-sg-block="${first.id}">${inner}</span></td></tr>`
      : `<tr><td style="padding:6px 0">${inner}</td></tr>`;
  }
  if (first.type === "image") {
    const inner = imagePiece(first, sig);
    return mark
      ? `<tr data-sg-line="${first.id}"><td style="padding:4px 0"><span class="sg-hl sg-hl-img" data-sg-block="${first.id}">${inner}</span></td></tr>`
      : `<tr><td style="padding:4px 0">${inner}</td></tr>`;
  }
  const secondary = line.some((b) => b.type !== "name" && b.type !== "text" && b.type !== "link");
  const style = secondary ? ` style="color:${SECONDARY}"` : "";
  const pieces = line.map((b) => (mark ? `<span data-sg-block="${b.id}">${piece(b, sig)}</span>` : piece(b, sig)));
  const inner = pieces.join(SEPARATOR);
  return mark
    ? `<tr data-sg-line="${first.id}"><td${style}><span class="sg-hl">${inner}</span></td></tr>`
    : `<tr><td${style}>${inner}</td></tr>`;
}

export function tableOpen(sig: Signature): string {
  return `<table cellpadding="0" cellspacing="0" border="0" style="font-family:${escapeHtml(FONT_CSS[sig.font] ?? FONT_CSS.arial)};font-size:${sig.fontSize}px;line-height:1.5;color:${escapeHtml(sig.textColor)}">`;
}

/** The signature as sent. Empty when nothing has content. */
export function compileSignature(sig: Signature, mark = false): string {
  const visible = sig.blocks.filter(hasContent);
  if (!visible.length) return "";
  // A lone Custom HTML block (a pasted signature) goes out exactly as pasted.
  if (visible.length === 1 && visible[0]!.type === "html" && !/^<tr[\s>]/i.test(visible[0]!.value.trim())) {
    const raw = visible[0]!.value.trim();
    return mark ? `<div data-sg-line="${visible[0]!.id}" data-sg-block="${visible[0]!.id}" class="sg-raw">${raw}</div>` : raw;
  }
  const head = visible[0]!;
  if (head.type === "image" && head.beside && visible.length > 1) {
    const rest = linesOf(visible.slice(1)).map((line) => `      ${compileLine(line, sig, mark)}`);
    const img = imagePiece(head, sig);
    const left = mark ? `<span class="sg-hl sg-hl-img" data-sg-block="${head.id}">${img}</span>` : img;
    return [
      tableOpen(sig),
      `  <tr${mark ? ` data-sg-line="${head.id}"` : ""}>`,
      `    <td style="padding-right:12px;vertical-align:top">${left}</td>`,
      `    <td style="vertical-align:top;border-left:1px solid #E3E5E8;padding-left:12px"><table cellpadding="0" cellspacing="0" border="0">`,
      ...rest,
      `    </table></td>`,
      `  </tr>`,
      `</table>`,
    ].join("\n");
  }
  const rows = linesOf(visible).map((line) => `  ${compileLine(line, sig, mark)}`);
  return [tableOpen(sig), ...rows, `</table>`].join("\n");
}

export function isEmptySignature(sig: Signature): boolean {
  return compileSignature(sig).trim().length === 0;
}

/** "Jordan Ellis · Founder · Ellis Design · (801) 555-0142" for list rows. */
export function signatureSummary(sig: Signature): string {
  const parts: string[] = [];
  for (const block of sig.blocks) {
    if (block.type === "image" || block.type === "divider") continue;
    const value =
      block.type === "html"
        ? unescapeHtml(block.value.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()
        : block.type === "link"
          ? block.label.trim() || hostOf(block.value.trim())
          : block.value.trim();
    if (value) parts.push(value);
    if (parts.length >= 4) break;
  }
  return parts.join(" · ").slice(0, 120);
}

// ---------- Assignment ----------

export function normEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function assignmentFor(lib: SignatureLibrary, account: string | null | undefined): SigAssignment {
  const key = account ? normEmail(account) : "";
  const own = key ? lib.byAccount[key] : undefined;
  const pick = own ?? lib.fallback;
  const valid = (id: string | null) => (id && lib.signatures.some((s) => s.id === id) ? id : null);
  return { newMessages: valid(pick.newMessages), replies: valid(pick.replies) };
}

export function setAssignment(
  lib: SignatureLibrary,
  account: string | null | undefined,
  patch: Partial<SigAssignment>,
): SignatureLibrary {
  const current = assignmentFor(lib, account);
  const next = { ...current, ...patch };
  if (!account) return { ...lib, fallback: next };
  return { ...lib, byAccount: { ...lib.byAccount, [normEmail(account)]: next } };
}

export function signatureFor(
  lib: SignatureLibrary,
  account: string | null | undefined,
  isReply: boolean,
): Signature | null {
  const pick = assignmentFor(lib, account);
  const id = isReply ? pick.replies : pick.newMessages;
  return lib.signatures.find((s) => s.id === id) ?? null;
}

export type SigUsage = { newMessages: string[]; replies: string[] };

/** Which of `accounts` use this signature. With no accounts, the fallback stands in as "". */
export function usageOf(lib: SignatureLibrary, sigIdValue: string, accounts: string[]): SigUsage {
  const list = accounts.length ? accounts : [""];
  const usage: SigUsage = { newMessages: [], replies: [] };
  for (const account of list) {
    const pick = assignmentFor(lib, account || null);
    if (pick.newMessages === sigIdValue) usage.newMessages.push(account);
    if (pick.replies === sigIdValue) usage.replies.push(account);
  }
  return usage;
}

function countLabel(n: number): string {
  return `${n} account${n === 1 ? "" : "s"}`;
}

/** Right-hand label in a signature list row. */
export function usageLabel(usage: SigUsage, accountCount: number): string {
  const n = usage.newMessages.length;
  const r = usage.replies.length;
  if (!n && !r) return "Not in use";
  const both = n > 0 && r > 0;
  const kind = both ? (accountCount <= 1 ? "New messages and replies" : "New and replies") : n ? "New messages" : "Replies";
  if (accountCount <= 1) return kind;
  return `${kind} · ${countLabel(new Set([...usage.newMessages, ...usage.replies]).size)}`;
}

function joinEmails(list: string[]): string {
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** Editor subtitle, e.g. "Used for new messages on jordan@ellisdesign.co". */
export function usageSentence(usage: SigUsage): string {
  const n = usage.newMessages.filter(Boolean);
  const r = usage.replies.filter(Boolean);
  const anyNew = usage.newMessages.length > 0;
  const anyReply = usage.replies.length > 0;
  if (!anyNew && !anyReply) return "Not in use yet. Pick it for an account on the Signatures page.";
  const sameSet = n.length === r.length && n.every((e) => r.includes(e));
  if (anyNew && anyReply && sameSet) {
    return n.length ? `Used for new messages and replies on ${joinEmails(n)}` : "Used for new messages and replies";
  }
  const parts: string[] = [];
  if (anyNew) parts.push(n.length ? `new messages on ${joinEmails(n)}` : "new messages");
  if (anyReply) parts.push(r.length ? `replies on ${joinEmails(r)}` : "replies");
  return `Used for ${parts.join("; ")}`;
}

export function removeSignature(lib: SignatureLibrary, id: string): SignatureLibrary {
  const clear = (a: SigAssignment): SigAssignment => ({
    newMessages: a.newMessages === id ? null : a.newMessages,
    replies: a.replies === id ? null : a.replies,
  });
  const byAccount: Record<string, SigAssignment> = {};
  for (const [key, value] of Object.entries(lib.byAccount)) byAccount[key] = clear(value);
  return { ...lib, signatures: lib.signatures.filter((s) => s.id !== id), byAccount, fallback: clear(lib.fallback) };
}

export function duplicateSignature(sig: Signature, names: string[]): Signature {
  let name = `${sig.name} copy`;
  for (let i = 2; names.includes(name); i++) name = `${sig.name} copy ${i}`;
  return { ...sig, id: sigId(), name, blocks: sig.blocks.map((b) => ({ ...b, id: sigId() })) };
}

export function uniqueName(base: string, names: string[]): string {
  if (!names.includes(base)) return base;
  for (let i = 2; ; i++) if (!names.includes(`${base} ${i}`)) return `${base} ${i}`;
}

/**
 * Adds a signature. The first one becomes the default everywhere (new messages and replies),
 * so a new user is done in one click.
 */
export function addSignature(lib: SignatureLibrary, sig: Signature, account?: string | null): SignatureLibrary {
  const first = lib.signatures.length === 0;
  let next: SignatureLibrary = { ...lib, signatures: [...lib.signatures, sig] };
  if (first) {
    const all = { newMessages: sig.id, replies: sig.id };
    next = { ...next, fallback: all };
    if (account) next = { ...next, byAccount: { ...next.byAccount, [normEmail(account)]: all } };
  }
  return next;
}

// ---------- Sending ----------

/** Body with the account's signature for this kind of message, or the body unchanged. */
export function signedBody(
  lib: SignatureLibrary,
  account: string | null | undefined,
  body: string,
  isReply: boolean,
): string {
  const sig = signatureFor(lib, account, isReply);
  if (!sig) return body;
  const inner = compileSignature(sig).trim();
  if (!inner) return body;
  if (body.toLowerCase().includes(WRAPPER_ID)) return body;
  const wrapped = `<div><br></div>\n<div class="${WRAPPER_CLASS}" id="${WRAPPER_ID}" data-smartmail="gmail_signature">\n${inner}\n</div>`;
  const html = looksLikeHTML(body) ? body : wrapPlain(body);
  const cut = lib.aboveQuote ? quoteStart(html) : -1;
  return cut >= 0 ? html.slice(0, cut) + wrapped + html.slice(cut) : html + wrapped;
}

// ---------- HTML -> blocks ----------

type Tag = { start: number; end: number; name: string; close: boolean };

function scanTags(html: string): Tag[] {
  const tags: Tag[] = [];
  const re = /<(\/?)(table|tr)\b[^>]*>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    tags.push({ start: m.index, end: m.index + m[0].length, name: m[2]!.toLowerCase(), close: m[1] === "/" });
  }
  return tags;
}

/** Splits a top-level table into its open tag, direct rows and anything around it. */
function splitTable(html: string): { before: string; open: string; rows: string[]; after: string } | null {
  const tags = scanTags(html);
  const first = tags[0];
  if (!first || first.name !== "table" || first.close) return null;
  let depth = 0;
  let rowStart = -1;
  const rows: string[] = [];
  for (const tag of tags) {
    if (tag.name === "table") {
      depth += tag.close ? -1 : 1;
      if (depth === 0) {
        return {
          before: html.slice(0, first.start),
          open: html.slice(first.start, first.end),
          rows,
          after: html.slice(tag.end),
        };
      }
      continue;
    }
    if (depth !== 1) continue;
    if (!tag.close) rowStart = tag.start;
    else if (rowStart >= 0) {
      rows.push(html.slice(rowStart, tag.end));
      rowStart = -1;
    }
  }
  return null;
}

const OWN_TABLE = /^<table cellpadding="0" cellspacing="0" border="0" style="([^"]*)">$/i;

function styleValue(style: string, prop: string): string | null {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(style);
  return m ? m[1]!.trim() : null;
}

function fontFromCss(css: string): SignatureFont | null {
  const unescaped = unescapeHtml(css);
  const exact = (Object.keys(FONT_CSS) as SignatureFont[]).find((f) => FONT_CSS[f] === unescaped);
  if (exact) return exact;
  const head = unescaped.split(",")[0]!.replace(/['"]/g, "").trim().toLowerCase();
  return (Object.keys(FONT_CSS) as SignatureFont[]).find((f) => FONT_CSS[f].split(",")[0]!.replace(/['"]/g, "").trim().toLowerCase() === head) ?? null;
}

function normalize(html: string): string {
  return html.replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
}

/** Splits a cell's inner HTML on the " · " separator, ignoring separators inside tags. */
function splitPieces(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  const tokens = inner.split(/(<[^>]+>)/);
  for (const token of tokens) {
    if (token.startsWith("<")) {
      if (/^<\//.test(token)) depth--;
      else if (!/\/>$/.test(token) && !/^<(br|img|hr)\b/i.test(token)) depth++;
      cur += token;
      continue;
    }
    if (depth > 0) {
      cur += token;
      continue;
    }
    const parts = token.split(/\s*(?:&middot;|·)\s*/);
    cur += parts[0];
    for (const part of parts.slice(1)) {
      out.push(cur);
      cur = part;
    }
  }
  out.push(cur);
  return out.map((p) => p.trim()).filter((p) => p.length > 0);
}

function textOf(html: string): string {
  return unescapeHtml(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[\d\s().-]{7,}$/;

function inferPiece(raw: string, hint: SigBlockType | null): SigBlock | null {
  let m = /^<a\s[^>]*href="mailto:([^"]*)"[^>]*>([\s\S]*?)<\/a>$/i.exec(raw);
  if (m) return makeBlock("email", { value: textOf(m[2]!) || unescapeHtml(m[1]!), linked: true });
  m = /^<a\s[^>]*href="tel:([^"]*)"[^>]*>([\s\S]*?)<\/a>$/i.exec(raw);
  if (m) return makeBlock("phone", { value: textOf(m[2]!) || unescapeHtml(m[1]!), linked: true });
  m = /^<a\s[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>$/i.exec(raw);
  if (m) return makeBlock("link", { value: unescapeHtml(m[1]!), label: unescapeHtml(m[2]!).trim() });
  m = /^<b\b[^>]*>([^<]*)<\/b>$/i.exec(raw);
  if (m) return makeBlock("name", { value: unescapeHtml(m[1]!).trim() });
  m = /^<span\b[^>]*>([^<]*(?:<br\s*\/?>[^<]*)*)<\/span>$/i.exec(raw);
  const plain = m ? m[1]! : raw;
  if (/<(?!br\b)[a-z]/i.test(plain)) return null;
  const value = textOf(plain);
  if (!value) return null;
  if (hint && hint !== "html" && hint !== "image" && hint !== "divider" && hint !== "link" && hint !== "name") {
    return makeBlock(hint, { value, linked: false });
  }
  if (EMAIL_RE.test(value)) return makeBlock("email", { value, linked: false });
  if (PHONE_RE.test(value) && value.replace(/\D/g, "").length >= 7) return makeBlock("phone", { value, linked: false });
  return makeBlock("text", { value });
}

function imageFrom(raw: string): SigBlock | null {
  const img = /^<img\b([^>]*)>$/i.exec(raw.trim());
  if (img) {
    const attrs = img[1]!;
    const src = /\bsrc="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    const width = Number(/\bwidth="(\d+)"/i.exec(attrs)?.[1] ?? 40);
    const alt = /\balt="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    return makeBlock("image", { imageData: unescapeHtml(src), imageWidth: width, label: unescapeHtml(alt) });
  }
  const tile = /^<table cellpadding="0" cellspacing="0" border="0"><tr><td width="(\d+)"[^>]*>[^<]*<\/td><\/tr><\/table>$/i.exec(raw.trim());
  if (tile) return makeBlock("image", { imageWidth: Number(tile[1]) });
  return null;
}

/** Reads one `<tr>` back into blocks. `hint` is the old line at the same position. */
function inferRow(row: string, hint: SigBlock[] | undefined): SigBlock[] | null {
  const cell = /^<tr\b[^>]*>\s*<td\b[^>]*>([\s\S]*)<\/td>\s*<\/tr>$/i.exec(row.trim());
  if (!cell || /<td\b/i.test(cell[1]!)) return null;
  const inner = cell[1]!.trim();
  if (/^<div style="[^"]*height:2px[^"]*">(?:&nbsp;|\s)*<\/div>$/i.test(inner)) return [makeBlock("divider")];
  const image = imageFrom(inner);
  if (image) return [image];
  const pieces = splitPieces(inner);
  if (!pieces.length) return null;
  const sameShape = hint && hint.length === pieces.length;
  const blocks: SigBlock[] = [];
  for (const [i, raw] of pieces.entries()) {
    const old = sameShape ? hint![i]! : null;
    const block = inferPiece(raw, old?.type ?? null);
    if (!block) return null;
    if (old && old.type === block.type) {
      block.id = old.id;
      block.linked = block.type === "email" || block.type === "phone" ? block.linked : old.linked;
    }
    block.sameLine = i > 0;
    blocks.push(block);
  }
  return blocks;
}

export type ParsedHtml = { blocks: SigBlock[]; style: Partial<Pick<Signature, "font" | "fontSize" | "textColor">> };

/**
 * Rebuilds blocks from HTML (Edit HTML → Back to visual). Rows that still match the current
 * blocks keep them; edited rows are read back where z8l understands them; anything else
 * becomes a Custom HTML block, so nothing is dropped.
 */
export function blocksFromHtml(html: string, current: Signature): ParsedHtml {
  const source = html.trim();
  if (!source) return { blocks: [], style: {} };
  if (normalize(source) === normalize(compileSignature(current))) return { blocks: current.blocks, style: {} };
  const whole = (): ParsedHtml => ({ blocks: [makeBlock("html", { value: source })], style: {} });
  const table = splitTable(source);
  if (!table) return whole();
  const own = OWN_TABLE.exec(table.open);
  if (!own) return whole();
  const style: ParsedHtml["style"] = {};
  const font = styleValue(own[1]!, "font-family");
  const size = Number.parseInt(styleValue(own[1]!, "font-size") ?? "", 10);
  const color = styleValue(own[1]!, "color");
  const parsedFont = font ? fontFromCss(font) : null;
  if (parsedFont && parsedFont !== current.font) style.font = parsedFont;
  if (Number.isFinite(size) && size !== current.fontSize && size >= 8 && size <= 32) style.fontSize = size;
  if (color && /^#[0-9a-f]{3,8}$/i.test(color) && color.toLowerCase() !== current.textColor.toLowerCase()) style.textColor = color;

  const blocks: SigBlock[] = [];
  const extra = (raw: string) => {
    if (raw.trim()) blocks.push(makeBlock("html", { value: raw.trim() }));
  };
  extra(table.before);

  let rows = table.rows;
  const visible = current.blocks.filter(hasContent);
  const head = visible[0];
  let oldLines = linesOf(visible);
  // Logo beside the text: one row, logo cell, then a nested table of rows.
  if (rows.length === 1) {
    const beside = /^<tr\b[^>]*>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<td\b[^>]*>\s*(<table\b[\s\S]*<\/table>)\s*<\/td>\s*<\/tr>$/i.exec(rows[0]!.trim());
    const logo = beside ? imageFrom(beside[1]!) : null;
    const nested = beside ? splitTable(beside[2]!) : null;
    if (logo && nested && !nested.before.trim() && !nested.after.trim()) {
      if (head?.type === "image") logo.id = head.id;
      logo.beside = true;
      blocks.push(logo);
      rows = nested.rows;
      oldLines = linesOf(head?.type === "image" && head.beside ? visible.slice(1) : visible);
    }
  }

  const known = new Map<string, SigBlock[][]>();
  for (const line of oldLines) {
    const key = normalize(compileLine(line, current));
    known.set(key, [...(known.get(key) ?? []), line]);
  }
  rows.forEach((row, index) => {
    const key = normalize(row);
    const reuse = known.get(key);
    if (reuse?.length) {
      blocks.push(...reuse.shift()!);
      return;
    }
    const inferred = inferRow(row, oldLines[index]);
    if (inferred) blocks.push(...inferred);
    else blocks.push(makeBlock("html", { value: row.trim() }));
  });
  extra(table.after);
  return { blocks, style };
}

// ---------- Migration from the single v1 signature ----------

function legacyBlocks(old: MailSignature): SigBlock[] {
  const out: SigBlock[] = [];
  const asHtml = (block: LegacyBlock) => {
    const row = compileBlock(block, old);
    if (row.trim()) out.push(makeBlock("html", { value: row.trim() }));
  };
  for (const block of old.blocks) {
    switch (block.kind) {
      case "text": {
        const text = block.text.trim();
        if (!text) break;
        const fancy = block.italic || block.underline || block.align !== "left" || (block.link.trim() && block.role !== "email");
        if (fancy) {
          asHtml(block);
          break;
        }
        const type: SigBlockType = block.role === "custom" ? "text" : block.role;
        out.push(makeBlock(type, { value: text }));
        break;
      }
      case "contact": {
        const fields = block.contactFields.filter((f) => f.enabled && f.value.trim());
        fields.forEach((field, i) => {
          const sameLine = block.contactLayout === "inline" && i > 0;
          const value = field.value.trim();
          if (field.kind === "phone") out.push(makeBlock("phone", { value, sameLine, linked: true }));
          else if (field.kind === "email") out.push(makeBlock("email", { value, sameLine }));
          else if (field.kind === "website") out.push(makeBlock("link", { value, label: hostOf(value), sameLine }));
          else out.push(makeBlock("text", { value, sameLine }));
        });
        break;
      }
      case "divider":
        out.push(makeBlock("divider"));
        break;
      case "image":
        if (block.imageData.trim() && !block.imageLink.trim() && block.imageRadius === 0) {
          const data = block.imageData.trim();
          out.push(
            makeBlock("image", {
              imageData: data.startsWith("data:") ? data : `data:image/jpeg;base64,${data}`,
              imageWidth: block.imageWidth,
              label: block.imageAlt,
            }),
          );
        } else asHtml(block);
        break;
      default:
        asHtml(block);
    }
  }
  return out;
}

/**
 * The v1 store kept one signature with an on/off switch and "Include on" chips. It becomes the
 * first signature; if it was on, it stays on for the same kinds of message. The untouched
 * placeholder template is not carried over (it was never sent).
 */
export function migrateLegacy(old: MailSignature | null): SignatureLibrary {
  const lib = emptyLibrary();
  if (!old) return lib;
  if (legacyIsBlank(old)) return lib;
  if (old.mode !== "html" && isPristineTemplate(old)) return lib;
  const sig: Signature = {
    ...newSignature("Signature"),
    font: old.font in FONT_CSS ? old.font : "arial",
    fontSize: Number.isFinite(old.fontSize) ? old.fontSize : 13,
    textColor: old.textColor || DEFAULT_TEXT,
    accentHex: old.accentHex || DEFAULT_ACCENT,
    blocks:
      old.mode === "html"
        ? [makeBlock("html", { value: old.htmlSource.trim() })]
        : legacyBlocks(old),
  };
  const live = old.enabled && !legacyIsPlaceholder(old);
  return {
    ...lib,
    signatures: [sig],
    fallback: {
      newMessages: live && old.onNewMessages ? sig.id : null,
      replies: live && old.onReplies ? sig.id : null,
    },
  };
}

/** The default template's text, unchanged apart from styling. */
function isPristineTemplate(old: MailSignature): boolean {
  const texts = old.blocks.map((b) =>
    b.kind === "text" ? b.text.trim() : b.kind === "contact" ? b.contactFields.filter((f) => f.enabled && f.value.trim()).map((f) => f.value.trim()).join("|") : b.kind,
  );
  return texts.join("\n") === ["Your name", "Title  ·  Company", "you@company.com", "divider"].join("\n");
}

// ---------- Load guard ----------

function cleanBlock(raw: unknown): SigBlock | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Partial<SigBlock>;
  if (!b.type || !(BLOCK_TYPES as string[]).concat("html").includes(b.type)) return null;
  return {
    ...makeBlock(b.type),
    ...b,
    id: typeof b.id === "string" && b.id ? b.id : sigId(),
    value: typeof b.value === "string" ? b.value : "",
    label: typeof b.label === "string" ? b.label : "",
    imageData: typeof b.imageData === "string" ? b.imageData : "",
    imageWidth: Number.isFinite(b.imageWidth) ? Number(b.imageWidth) : 40,
  } as SigBlock;
}

export function cleanLibrary(raw: unknown): SignatureLibrary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<SignatureLibrary>;
  if (r.version !== 2 || !Array.isArray(r.signatures)) return null;
  const signatures: Signature[] = r.signatures
    .filter((s): s is Signature => Boolean(s && typeof s === "object" && typeof (s as Signature).id === "string"))
    .map((s) => ({
      ...newSignature(typeof s.name === "string" && s.name.trim() ? s.name : "Signature"),
      ...s,
      font: s.font && s.font in FONT_CSS ? s.font : "arial",
      fontSize: Number.isFinite(s.fontSize) ? s.fontSize : 13,
      blocks: Array.isArray(s.blocks) ? s.blocks.map(cleanBlock).filter((b): b is SigBlock => Boolean(b)) : [],
    }));
  const pick = (a: unknown): SigAssignment => {
    const v = (a ?? {}) as Partial<SigAssignment>;
    return {
      newMessages: typeof v.newMessages === "string" ? v.newMessages : null,
      replies: typeof v.replies === "string" ? v.replies : null,
    };
  };
  const byAccount: Record<string, SigAssignment> = {};
  for (const [key, value] of Object.entries(r.byAccount ?? {})) byAccount[normEmail(key)] = pick(value);
  return {
    version: 2,
    signatures,
    byAccount,
    fallback: pick(r.fallback),
    aboveQuote: r.aboveQuote !== false,
  };
}

/**
 * Wraps long lines for the Edit HTML view. Breaks only where whitespace already is (between
 * attributes, between words) or between two tags, so the markup means exactly the same.
 */
export function prettyHtml(html: string, width = 76): string {
  const out: string[] = [];
  for (const line of html.split("\n")) {
    if (line.length <= width) {
      out.push(line);
      continue;
    }
    const indent = /^\s*/.exec(line)![0];
    const text = line.slice(indent.length);
    // Break opportunities: [index, chars to drop]. A space outside quotes, or between "><".
    const breaks: [number, number][] = [];
    let inTag = false;
    let quote = "";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (quote) {
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === "<") inTag = true;
      else if (ch === ">") {
        inTag = false;
        if (text[i + 1] === "<") breaks.push([i + 1, 0]);
      } else if (inTag && (ch === '"' || ch === "'")) quote = ch;
      else if (ch === " " && i > 0) breaks.push([i, 1]);
    }
    let start = 0;
    let prefix = indent;
    while (prefix.length + (text.length - start) > width) {
      const limit = start + width - prefix.length;
      let pick: [number, number] | null = null;
      let tagPick: [number, number] | null = null;
      for (const b of breaks) {
        if (b[0] <= start) continue;
        if (b[0] > limit && pick) break;
        pick = b;
        if (b[1] === 0) tagPick = b;
        if (b[0] > limit) break;
      }
      // Prefer breaking between two tags when that still fills a fair part of the line.
      if (tagPick && pick && tagPick !== pick && pick[0] <= limit && tagPick[0] - start > (limit - start) * 0.4) pick = tagPick;
      if (!pick) break;
      out.push(prefix + text.slice(start, pick[0]));
      start = pick[0] + pick[1];
      prefix = `${indent}    `;
    }
    out.push(prefix + text.slice(start));
  }
  return out.join("\n");
}
