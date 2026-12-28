import { createHash } from "node:crypto";
import { withMessageFace } from "./conversationFace.js";
import { decodeHtmlEntities } from "./htmlEntities.js";
import { decodeBase64Url, decodeBase64UrlText } from "./pkce.js";
import { calendarParts, looksLikeInvite } from "./inviteDetect.js";
import { parseIcs } from "./inviteParse.js";
import { smartCardFields } from "./smartCardParse.js";
import { applyingProfile, parseProfile } from "./personProfile.js";
import {
  peelHtmlSignature,
  peelPlainSignature,
  promoteAltText,
  signatureScore,
  splitAfterLeadingQuotedBlock,
  type PeelHints,
} from "./signatureParse.js";
import { noteEmailed } from "./recentRecipients.js";
import type { GmailMessage, GmailPayload, GmailThread } from "./gmailApi.js";
import { parseList, parseSender, withoutVia } from "./mailAddress.js";
import type { MailboxAddr } from "./mailAddress.js";
import {
  addSeenName,
  initialsFrom,
  looksSharedSender,
  NAME_RANK,
  nameSourceOf,
  rankedName,
} from "./personNames.js";
import { parseListUnsubscribe } from "./unsubscribe.js";
import { findReactionEmoji, hasReactionPartType, singleInReplyTo, snippetLooksLikeReaction } from "./emailReaction.js";
import type {
  Attachment,
  Conversation,
  InboxTab,
  Mailbox,
  Message,
  Person,
  PersonColor,
} from "./types.js";

const COLORS: PersonColor[] = ["purple", "green", "yellow", "cyan", "pink", "blue", "orange", "red"];

export function stableUuid(...parts: string[]): string {
  const digest = createHash("sha256").update(parts.join("\u{1e}")).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function hashedColor(value: string): PersonColor {
  const sum = [...Buffer.from(value, "utf8")].reduce((acc, byte) => (acc + byte) | 0, 0);
  return COLORS[sum % COLORS.length]!;
}

export { initialsFrom };

export { parseList, parseMailbox, parseSender } from "./mailAddress.js";
export type { MailboxAddr } from "./mailAddress.js";

export function mailboxFromLabels(labels: Set<string>): Mailbox | null {
  if (labels.has("TRASH")) return "trash";
  // SPAM+INBOX is in the Inbox in Gmail (and in Spam). Collapsing it to Spam
  // hid the thread from the Inbox entirely; Inbox wins the single mailbox,
  // and `inSpam` on the conversation keeps it admitted to the Spam list.
  if (labels.has("INBOX")) return "inbox";
  if (labels.has("SPAM")) return "spam";
  if (labels.has("SENT")) return "sent";
  if (labels.has("DRAFT")) return "drafts";
  return "archive";
}

/**
 * Thread mailbox from per-message labels. Gmail can add INBOX to a new reply while older
 * messages stay TRASH; unioning every label would pin the whole thread to Trash. Derive the
 * mailbox from non-trashed messages when any exist, and only call the thread Trash when every
 * message is trashed.
 */
export function threadMailboxFromMessageLabels(
  messageLabelIds: readonly (readonly string[] | undefined)[],
): Mailbox | null {
  const active = new Set<string>();
  let hasActive = false;
  for (const ids of messageLabelIds) {
    const labels = new Set(ids ?? []);
    // A new reply can carry INBOX while older messages stay TRASH. Count a message
    // as live when it is not trashed, or when Gmail has put it back in Inbox.
    if (labels.has("TRASH") && !labels.has("INBOX")) continue;
    hasActive = true;
    for (const label of labels) {
      if (label === "TRASH") continue;
      active.add(label);
    }
  }
  if (!hasActive) return "trash";
  return mailboxFromLabels(active);
}

/**
 * Tab for an inbox thread, from the labels of its latest INBOX message (the
 * caller picks that message; a sent reply carries no category and must not
 * re-tab the thread). No category label means Primary: Gmail's Primary is
 * inbox-minus-the-other-categories, including accounts with categories off
 * and mail Gmail never categorised.
 */
export function inboxTabFromLatest(labels: Set<string>, mailbox: Mailbox): InboxTab | null {
  if (mailbox !== "inbox") return null;
  const next = new Set(labels);
  if (next.has("TRASH") || next.has("DRAFT")) return null;
  // SPAM+INBOX still tabs by its category (usually none -> Primary).
  if (next.has("CATEGORY_SOCIAL")) return "social";
  if (next.has("CATEGORY_PROMOTIONS")) return "promotions";
  if (next.has("CATEGORY_UPDATES")) return "updates";
  if (next.has("CATEGORY_FORUMS")) return "forums";
  return "primary";
}

function userLabelIDs(labels: Set<string>): string[] {
  return [...labels].filter((id) => id.startsWith("Label_") || id.startsWith("local-")).sort();
}

/**
 * Add an address to the people of this batch. `source` says who wrote the name:
 * "header" for the sender's own From header, "mention" for a name someone else typed in To/Cc.
 */
function remember(
  mailbox: MailboxAddr | null,
  people: Map<string, Person>,
  source: "header" | "mention",
): void {
  if (!mailbox) return;
  const name = mailbox.name?.trim() ?? "";
  const existing = people.get(mailbox.email);
  if (existing) {
    if (source === "header") existing.seenNames = addSeenName(existing.seenNames, withoutVia(name));
    if (!name) return;
    const kept = rankedName(
      { name: existing.name, source: nameSourceOf(existing) },
      { name: withoutVia(name) || name, source },
      mailbox.email,
    );
    existing.name = kept.name;
    existing.nameSource = kept.source;
    existing.initials = initialsFrom(existing.name);
    return;
  }
  const shown = withoutVia(name) || name;
  const display = shown || mailbox.email.split("@")[0] || mailbox.email;
  people.set(mailbox.email, {
    name: display,
    email: mailbox.email,
    initials: initialsFrom(display),
    color: hashedColor(mailbox.email),
    nameSource: shown ? source : "local",
    seenNames: source === "header" && shown ? [shown] : undefined,
  });
}

function headerMap(payload?: GmailPayload): Record<string, string> {
  const map: Record<string, string> = {};
  for (const header of payload?.headers ?? []) {
    map[header.name.toLowerCase()] = header.value;
  }
  return map;
}

export function normalizeRfcMessageID(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const id = raw.trim().replace(/^<|>$/g, "").trim();
  return id || undefined;
}

/** Charset declared on a part (`Content-Type: text/plain; charset=iso-8859-1`), if any. */
export function partCharset(part: GmailPayload): string | undefined {
  const contentType = headerMap(part)["content-type"] ?? part.mimeType ?? "";
  const match = /charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType);
  return match?.[1]?.trim().toLowerCase() || undefined;
}

/**
 * Decode a Gmail part body in its declared charset. Forcing UTF-8 turned
 * iso-8859-1 / windows-1252 / shift_jis mail into permanent mojibake (the
 * stored body is marked complete, so it is never refetched). Unknown or
 * bogus charsets fall back to UTF-8; a BOM, when present, wins via TextDecoder.
 */
export function decodePartText(data: string, charset?: string): string {
  const bytes = decodeBase64Url(data);
  if (charset && charset !== "utf-8" && charset !== "utf8") {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      /* unknown label: fall through to UTF-8 */
    }
  }
  return bytes.toString("utf8");
}

function isAttachmentPart(part: GmailPayload): boolean {
  if (part.filename?.trim()) return true;
  return headerMap(part)["content-disposition"]?.toLowerCase().includes("attachment") ?? false;
}

function decodeParts(payload?: GmailPayload): { plain?: string; html?: string } {
  if (!payload) return {};
  const plainParts: string[] = [];
  const htmlParts: string[] = [];
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "text/plain").toLowerCase().split(";")[0]!.trim();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    if (mime !== "text/plain" && mime !== "text/html") return;
    // A .txt/.html attachment is a file, not the letter. Taking it as the body
    // (it often walks first) hid the real message.
    if (isAttachmentPart(part)) return;
    const data = part.body?.data;
    if (!data) return;
    const decoded = decodePartText(data, partCharset(part));
    if (!decoded) return;
    const bucket = mime === "text/plain" ? plainParts : htmlParts;
    // Multipart mail can carry the letter in several text segments; keep them
    // all instead of only the first. Exact repeats (alternative copies) drop.
    if (!bucket.includes(decoded)) bucket.push(decoded);
  };
  walk(payload);
  return {
    plain: plainParts.length ? plainParts.join("\n\n") : undefined,
    html: htmlParts.length ? htmlParts.join("\n") : undefined,
  };
}

/**
 * True when the letter itself lives behind an attachmentId (Gmail does this
 * for large bodies) and no inline copy of that mime type arrived. Such a
 * message must stay partial: stored as complete with an empty body, opening
 * the thread would never refetch it.
 */
export function bodyBehindAttachmentId(payload?: GmailPayload): boolean {
  if (!payload) return false;
  const inline = new Set<string>();
  const behind = new Set<string>();
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "").toLowerCase().split(";")[0]!.trim();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    if (mime !== "text/plain" && mime !== "text/html") return;
    if (isAttachmentPart(part)) return;
    if (part.body?.data) inline.add(mime);
    else if (part.body?.attachmentId) behind.add(mime);
  };
  walk(payload);
  // One inline rendition (plain or html) is a readable letter; only a letter
  // with no inline rendition at all is missing.
  return behind.size > 0 && inline.size === 0;
}

function htmlToText(html: string): string {
  return decodeHtmlEntities(
    promoteAltText(html)
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<\/div>/gi, "\n")
      .replace(/<\/h[1-6]>/gi, "\n")
      .replace(/<\/t[dh]>/gi, "\n")
      .replace(/<\/tr>/gi, "\n")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\u00a0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const WEEKDAY = "Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?";
const OUTLOOK_FROM_SENT = new RegExp(
  `\\bFrom:\\s+\\S[\\s\\S]{0,200}?\\bSent:\\s+(?:${WEEKDAY})\\b`,
  "i",
);

function splitHtmlQuote(html: string): { visible: string; quoted: string } {
  const markers = [
    /class\s*=\s*["'][^"']*gmail_quote/i,
    /class\s*=\s*["'][^"']*gmail_attr/i,
    /class\s*=\s*["'][^"']*gmail_quote_container/i,
    /id\s*=\s*["']?divRplyFwdMsg/i,
    /id\s*=\s*["']?appendonsend/i,
    /class\s*=\s*["'][^"']*yahoo_quoted/i,
    /OutlookMessageHeader/i,
    /<blockquote\b/i,
    /-----Original Message-----/i,
    /Begin forwarded message:/i,
  ];
  let idx = -1;
  for (const re of markers) {
    const match = html.search(re);
    if (match >= 0 && (idx < 0 || match < idx)) idx = match;
  }
  const zendesk = zendeskQuoteCut(html);
  if (zendesk >= 0 && (idx < 0 || zendesk < idx)) idx = zendesk;
  const fromLabel = html.search(
    /<(?:b|strong)[^>]*>\s*(?:<span[^>]*>\s*)?From:\s*(?:<\/span>\s*)?<\/(?:b|strong)>/i,
  );
  if (fromLabel >= 0) {
    const window = html.slice(fromLabel, fromLabel + 900).toLowerCase();
    if (
      (window.includes("sent:") || window.includes("date:")) &&
      (window.includes("to:") || window.includes("subject:")) &&
      (idx < 0 || fromLabel < idx)
    ) {
      idx = fromLabel;
    }
  }
  const fromSent = html.search(OUTLOOK_FROM_SENT);
  if (fromSent > 0 && (idx < 0 || fromSent < idx)) idx = fromSent;
  const hr = html.search(/<hr\b[^>]*>[\s\S]{0,400}From:/i);
  if (hr >= 0 && (idx < 0 || hr < idx)) idx = hr;
  if (idx < 0) return { visible: html, quoted: "" };
  const open = html.lastIndexOf("<", idx);
  const tagStart = open >= 0 && idx - open < 240 ? open : idx;
  const start = expandQuoteStart(html, tagStart);
  const visible = html.slice(0, start);
  if (!visible.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim()) {
    return { visible: html, quoted: "" };
  }
  return { visible, quoted: html.slice(start) };
}

function zendeskQuoteCut(html: string): number {
  const re = /<table\b[^>]*\bclass\s*=\s*["'][^"']*zd-liquid-comment/gi;
  const first = re.exec(html);
  if (!first) return -1;
  const second = re.exec(html);
  return second ? second.index : -1;
}

/** Keep the leading `<br>` spacer with the quote, not with the visible reply. */
function expandQuoteStart(html: string, start: number): number {
  let index = start;
  while (index > 0) {
    const before = html.slice(0, index);
    const trimmed = before.replace(/(?:\s|&nbsp;|\u00a0)+$/i, "");
    if (trimmed.length !== before.length) {
      index = trimmed.length;
      continue;
    }
    const br = /<br\s*\/?>$/i.exec(before);
    if (br) {
      index = br.index;
      continue;
    }
    const emptyDiv = /<div\b[^>]*>\s*(?:<br\s*\/?>\s*)*<\/div>$/i.exec(before);
    if (emptyDiv) {
      index = emptyDiv.index;
      continue;
    }
    break;
  }
  return index;
}

function splitPlainQuote(plain: string): { visible: string; quoted: string } {
  const lines = plain.replace(/\r\n/g, "\n").split("\n");
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (/^On .{8,240}wrote:\s*$/i.test(trimmed)) {
      cut = i;
      break;
    }
    if (trimmed && i + 1 < lines.length && /^On .{8,240}wrote:\s*$/i.test(`${trimmed} ${(lines[i + 1] ?? "").trim()}`)) {
      cut = i;
      break;
    }
    if (/^-----Original Message-----$/i.test(trimmed) || /^Begin forwarded message:$/i.test(trimmed)) {
      cut = i;
      break;
    }
    if (/^[_—–-]{8,}$/.test(trimmed.replace(/\s+/g, ""))) {
      cut = i;
      break;
    }
    if (trimmed.toLowerCase().startsWith("from:")) {
      const window = lines.slice(i, i + 7).join("\n").toLowerCase();
      if ((window.includes("sent:") || window.includes("date:")) && (window.includes("to:") || window.includes("subject:"))) {
        cut = i;
        break;
      }
    }
  }
  if (cut >= lines.length) {
    const inline =
      /\bOn\s+(?:Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?),?\s+\S[^\n]{0,160}?(?:\d{4}|<[^>\s]+@[^>\s]+>)[^\n]{0,160}?\s+wrote:/i.exec(
        plain,
      );
    if (inline && inline.index > 0) {
      const visible = plain.slice(0, inline.index).trim();
      if (visible) return { visible, quoted: plain.slice(inline.index).trim() };
    }
    return { visible: plain, quoted: "" };
  }
  const visible = lines.slice(0, cut).join("\n").trim();
  const quoted = lines.slice(cut).join("\n").trim();
  if (!visible) return splitAfterLeadingQuotedBlock(lines, cut) ?? { visible: plain, quoted: "" };
  return { visible, quoted };
}

/**
 * Join the signature pieces found in the sender's own part of a message. The HTML and plain-text
 * parts of one email usually carry the same signature, so a piece already contained in another is dropped.
 */
export function joinOwnSignatures(pieces: string[]): string {
  const kept: string[] = [];
  for (const piece of pieces.map((p) => p.trim()).filter(Boolean)) {
    const folded = foldText(piece);
    if (kept.some((other) => foldText(other).includes(folded))) continue;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (folded.includes(foldText(kept[i]!))) kept.splice(i, 1);
    }
    kept.push(piece);
  }
  return kept.join("\n").trim();
}

function foldText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** A lone thank-you or a lone first name stays in the letter. It is not contact data. */
function storedSignature(signature: string, hints: PeelHints): string {
  const text = signature.trim();
  if (!text) return "";
  if (!signatureScore(text, hints.senderName ?? "", hints.senderEmail ?? "", false).pass) return "";
  return text;
}

const MAX_INLINE_BYTES = 400_000;

export function clipMime(payload?: GmailPayload, hints: PeelHints = {}): {
  body: string;
  quoted?: string;
  htmlBody?: string;
  rawHtml?: string;
  signatureBody?: string;
} {
  const parts = decodeParts(payload);
  if (parts.html) {
    const split = splitHtmlQuote(parts.html);
    const peeled = peelHtmlSignature(split.visible || parts.html, hints);
    const plainSplit = splitPlainQuote(htmlToText(peeled.visible));
    let visibleHtml = peeled.visible;
    if (plainSplit.quoted && plainSplit.visible.length >= 8) {
      const cut = visibleHtml.search(OUTLOOK_FROM_SENT);
      if (cut > 0) visibleHtml = visibleHtml.slice(0, cut);
    }
    const plainPeeled = peelPlainSignature(plainSplit.visible || htmlToText(visibleHtml), hints);
    // Only the part this sender wrote counts. A signature inside the quoted history belongs to
    // whoever wrote that earlier message, so it is left out of this message's signature.
    const sigInQuote = peelHtmlSignature(split.quoted, hints);
    const signature = storedSignature(joinOwnSignatures([htmlToText(peeled.signature), plainPeeled.signature]), hints);
    const quoted = htmlToText(sigInQuote.visible || split.quoted) || plainSplit.quoted || undefined;
    return {
      body: plainPeeled.body || htmlToText(visibleHtml) || htmlToText(parts.html),
      quoted,
      htmlBody: visibleHtml,
      rawHtml: parts.html,
      signatureBody: signature || undefined,
    };
  }
  if (parts.plain) {
    const split = splitPlainQuote(decodeHtmlEntities(parts.plain));
    const peeled = peelPlainSignature(split.visible, hints);
    return {
      body: peeled.body,
      quoted: split.quoted || undefined,
      signatureBody: storedSignature(peeled.signature, hints) || undefined,
    };
  }
  return { body: "" };
}

function headerOf(part: GmailPayload, name: string): string {
  return headerMap(part)[name] ?? "";
}

function contentIdOf(part: GmailPayload): string | null {
  const raw = headerOf(part, "content-id").trim();
  if (!raw) return null;
  return normalizeCid(raw) || null;
}

function contentLocationOf(part: GmailPayload): string | null {
  const raw = headerOf(part, "content-location").trim();
  if (!raw) return null;
  return normalizeCid(raw.replace(/^cid:/i, "")) || null;
}

/** Word OLE placeholders — not user-facing images. */
export function isJunkAttachmentFilename(filename: string): boolean {
  const base = filename.trim().split(/[/\\]/).pop() ?? filename;
  return /^~wrd\d+/i.test(base) || /^~wrl\d+/i.test(base);
}

/** Outlook/Word auto-names for CID inline images (image001.png). */
export function isOutlookInlineImageName(filename: string): boolean {
  const base = filename.trim().split(/[/\\]/).pop() ?? filename;
  return /^image\d{3}\.(png|jpe?g|gif|bmp|wmz)$/i.test(base);
}

function imageMimeOf(part: GmailPayload): string | null {
  const mime = (part.mimeType ?? "application/octet-stream").toLowerCase().split(";")[0]?.trim() ?? "";
  if (mime.startsWith("image/")) return mime;
  const name = (part.filename ?? "").toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".gif")) return "image/gif";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".bmp")) return "image/bmp";
  return null;
}

function rememberCid(
  map: Map<string, { mime: string; base64: string }>,
  cid: string,
  dataUrl: { mime: string; base64: string },
) {
  map.set(cid, dataUrl);
  const local = cid.split("@")[0];
  if (local && !map.has(local)) map.set(local, dataUrl);
}

function collectCidData(payload?: GmailPayload): Map<string, { mime: string; base64: string }> {
  const map = new Map<string, { mime: string; base64: string }>();
  if (!payload) return map;
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "application/octet-stream").toLowerCase();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    const filename = (part.filename ?? "").trim();
    if (filename && isJunkAttachmentFilename(filename)) return;
    const cid = contentIdOf(part) ?? contentLocationOf(part);
    const data = part.body?.data;
    if (!cid || !data) return;
    const imageMime = imageMimeOf(part);
    if (!imageMime) return;
    const bytes = decodeBase64Url(data);
    if (bytes.length === 0 || bytes.length > MAX_INLINE_BYTES) return;
    const payload = { mime: imageMime, base64: bytes.toString("base64") };
    rememberCid(map, cid, payload);
    if (filename) rememberCid(map, filename.toLowerCase(), payload);
  };
  walk(payload);
  return map;
}

function normalizeCid(raw: string): string {
  let cid = raw.replace(/^<|>$/g, "").trim().toLowerCase();
  try {
    cid = decodeURIComponent(cid);
  } catch {
    /* keep */
  }
  return cid;
}

/**
 * Where inline images go. By default they stay as data URLs. The sync worker installs
 * the blob store here so each image is saved once and HTML carries a short URL.
 */
export type InlineImageSink = (mime: string, bytes: Buffer) => string | null;
let inlineImageSink: InlineImageSink | null = null;

export function setInlineImageSink(sink: InlineImageSink | null): void {
  inlineImageSink = sink;
}

function inlineImageUrl(part: { mime: string; base64: string }): string {
  if (inlineImageSink) {
    const url = inlineImageSink(part.mime, Buffer.from(part.base64, "base64"));
    if (url) return url;
  }
  return `data:${part.mime};base64,${part.base64}`;
}

function rewriteCidImages(
  html: string,
  cids: Map<string, { mime: string; base64: string }>,
): { html: string; inlined: Set<string> } {
  const inlined = new Set<string>();
  if (!cids.size) return { html, inlined };

  const lookup = (raw: string) => {
    const cid = normalizeCid(raw);
    return { cid, part: cids.get(cid) ?? cids.get(cid.split("@")[0] ?? "") };
  };
  const mark = (cid: string) => {
    inlined.add(cid);
    const local = cid.split("@")[0];
    if (local) inlined.add(local);
  };
  const dataUrl = inlineImageUrl;

  let next = html.replace(/\bsrc\s*=\s*(["']?)cid:([^"'>\s]+)\1/gi, (match, quote: string, raw: string) => {
    const { cid, part } = lookup(raw);
    if (!part) return match;
    mark(cid);
    const q = quote || '"';
    return `src=${q}${dataUrl(part)}${q}`;
  });
  next = next.replace(/\bbackground\s*=\s*(["']?)cid:([^"'>\s]+)\1/gi, (match, quote: string, raw: string) => {
    const { cid, part } = lookup(raw);
    if (!part) return match;
    mark(cid);
    const q = quote || '"';
    return `background=${q}${dataUrl(part)}${q}`;
  });
  next = next.replace(/url\(\s*(['"]?)cid:([^'")\s]+)\1\s*\)/gi, (match, quote: string, raw: string) => {
    const { cid, part } = lookup(raw);
    if (!part) return match;
    mark(cid);
    return `url(${quote}${dataUrl(part)}${quote})`;
  });
  return { html: next, inlined };
}

export type CidFetch = {
  gmailMessageID: string;
  attachmentId: string;
  cid: string;
  mime: string;
  filename?: string;
};

function referencedCids(html: string): Set<string> {
  const set = new Set<string>();
  const add = (raw: string) => {
    const cid = normalizeCid(raw);
    if (!cid) return;
    set.add(cid);
    const local = cid.split("@")[0];
    if (local) set.add(local);
  };
  html.replace(/\bcid:([^"'>\s)]+)/gi, (_, raw: string) => {
    add(raw);
    return "";
  });
  return set;
}

export function collectCidFetches(payload: GmailPayload | undefined, gmailMessageID: string): CidFetch[] {
  const out: CidFetch[] = [];
  if (!payload) return out;
  const needed = referencedCids(decodeParts(payload).html ?? "");
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "").toLowerCase();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    const filename = (part.filename ?? "").trim();
    if (filename && isJunkAttachmentFilename(filename)) return;
    const attachmentId = part.body?.attachmentId;
    if (!attachmentId || part.body?.data) return;
    const imageMime = imageMimeOf(part);
    if (!imageMime) return;
    const cid = contentIdOf(part);
    const location = contentLocationOf(part);
    const fileKey = filename.toLowerCase();
    const referenced =
      Boolean(fileKey) && (needed.has(fileKey) || needed.has(fileKey.replace(/\.[^.]+$/, "")));
    if (!cid && !location && !referenced) return;
    out.push({
      gmailMessageID,
      attachmentId,
      cid: cid ?? location ?? fileKey,
      mime: imageMime,
      filename: fileKey || undefined,
    });
  };
  walk(payload);
  return out;
}

function filenameMatchesInlined(filename: string, inlined: Set<string>): boolean {
  const name = filename.trim().toLowerCase();
  if (!name) return false;
  if (inlined.has(name)) return true;
  const stem = name.replace(/\.[^.]+$/, "");
  for (const cid of inlined) {
    if (cid === name || cid === stem) return true;
    if (cid.startsWith(`${name}@`) || cid.startsWith(`${stem}@`)) return true;
  }
  return false;
}

export function applyCidDataToMessages(
  messages: Record<string, Message[]>,
  byMessage: Map<string, Map<string, { mime: string; base64: string }>>,
): void {
  for (const list of Object.values(messages)) {
    for (let i = 0; i < list.length; i++) {
      const message = list[i]!;
      const gmailId = message.gmailMessageID;
      if (!gmailId) continue;
      const cids = byMessage.get(gmailId);
      if (!cids?.size) continue;
      const inlined = new Set<string>();
      let htmlBody = message.htmlBody;
      let rawHtmlBody = message.rawHtmlBody;
      let changed = false;
      if (message.htmlBody) {
        const next = rewriteCidImages(message.htmlBody, cids);
        if (next.html !== message.htmlBody) {
          htmlBody = next.html;
          changed = true;
        }
        for (const cid of next.inlined) inlined.add(cid);
      }
      if (message.rawHtmlBody) {
        const next = rewriteCidImages(message.rawHtmlBody, cids);
        if (next.html !== message.rawHtmlBody) {
          rawHtmlBody = next.html;
          changed = true;
        }
        for (const cid of next.inlined) inlined.add(cid);
      }
      let attachments = message.attachments;
      if (inlined.size && message.attachments.length) {
        const filtered = message.attachments.filter((file) => !filenameMatchesInlined(file.filename, inlined));
        if (filtered.length !== message.attachments.length) {
          attachments = filtered;
          changed = true;
        }
      }
      // Replace the object when bytes change so a later row diff sees this message.
      if (changed) list[i] = { ...message, htmlBody, rawHtmlBody, attachments };
    }
  }
}

export function messageHasLeftoverInlineChips(message: Message): boolean {
  if (message.attachments.length === 0) return false;
  if (message.attachments.some((file) => isJunkAttachmentFilename(file.filename))) return true;
  const html = `${message.htmlBody ?? ""}\n${message.rawHtmlBody ?? ""}`;
  if (htmlHasUnresolvedCid(html)) return false;
  if (!/data:image\/|z8l-blob:\/\//i.test(html)) return false;
  return message.attachments.some((file) => isOutlookInlineImageName(file.filename));
}

export function htmlHasUnresolvedCid(html: string | undefined): boolean {
  // A picture that is still a cid: source. "cid:" in alt text is a saved image.
  return Boolean(html && /\bsrc\s*=\s*["']?\s*cid:/i.test(html));
}

function collectAttachments(
  payload: GmailPayload | undefined,
  messageID: string,
  accountEmail: string,
  inlinedCids: Set<string>,
): Attachment[] {
  if (!payload) return [];
  const result: Attachment[] = [];
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "").toLowerCase();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    const cid = contentIdOf(part);
    if (cid && (inlinedCids.has(cid) || inlinedCids.has(cid.split("@")[0] ?? ""))) return;
    const filename = part.filename?.trim();
    if (filename && isJunkAttachmentFilename(filename)) return;
    if (filename && filenameMatchesInlined(filename, inlinedCids)) return;
    const disposition = headerOf(part, "content-disposition").toLowerCase();
    const image = Boolean(imageMimeOf(part));
    const explicitAttachment = disposition.includes("attachment");
    if (
      !explicitAttachment &&
      image &&
      (cid || disposition.includes("inline") || (filename ? isOutlookInlineImageName(filename) : false))
    ) {
      return;
    }
    const attachmentId = part.body?.attachmentId;
    if (!filename && !attachmentId) return;
    if (!filename) return;
    const kind: Attachment["kind"] = mime.startsWith("image/") ? "image" : "file";
    result.push({
      id: stableUuid("att", accountEmail, messageID, filename, attachmentId ?? ""),
      filename,
      byteCount: part.body?.size ?? 0,
      kind,
      gmailAttachmentID: attachmentId,
      gmailMessageID: messageID,
      mimeType: mime || undefined,
      partId: part.partId,
    });
  };
  walk(payload);
  return result;
}

/**
 * Calendar invite on one Gmail message. A part with inline data (full fetches) is parsed right
 * here, so opening a thread or warming its body costs nothing extra. A part seen without data
 * ("files" fetches, named-only .ics) or headers that look like a calendar message only leave a
 * hint for the invite scanner. Unnamed inline `text/calendar` parts count: Outlook and Teams send
 * their invite that way and nothing else in the message names it.
 */
export function inviteFields(
  gmail: GmailMessage,
  headers: Record<string, string>,
  accountEmail: string,
): Pick<Message, "invite" | "inviteHint"> {
  const parts = calendarParts(gmail.payload);
  for (const part of parts) {
    if (!part.data) continue;
    const invite = parseIcs(decodeBase64UrlText(part.data), { selfEmails: [accountEmail] });
    if (invite) return { invite };
  }
  const named = parts.find((part) => part.attachmentId);
  if (parts.length) return { inviteHint: { via: "part", ...(named?.attachmentId ? { attachmentId: named.attachmentId } : {}) } };
  // Bare-header guesses only matter when the part tree is unknown (metadata sync).
  const hasTree = Boolean(gmail.payload?.parts?.length);
  if (
    !hasTree &&
    looksLikeInvite({
      from: headers.from,
      subject: headers.subject,
      contentType: headers["content-type"],
      contentClass: headers["content-class"],
      topMimeType: gmail.payload?.mimeType,
      snippet: gmail.snippet,
    })
  ) {
    return { inviteHint: { via: "headers" } };
  }
  return {};
}

function notificationCardFields(
  invite: Pick<Message, "invite" | "inviteHint">,
  args: { from: string; subject: string; body: string; snippet?: string; html?: string },
): Pick<Message, "smartCard"> {
  if (invite.invite || invite.inviteHint) return {};
  return smartCardFields(args);
}

export type MappedMail = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Person[];
  /** Threads Gmail returned with no messages: the local copy is a ghost. */
  droppedConversationIDs: string[];
  /** Gmail thread ids whose mapping threw. Park and retry; do not delete. */
  failedThreadIDs: string[];
};

export function mapThreads(
  threads: GmailThread[],
  accountEmail: string,
  isPartial: boolean,
): MappedMail {
  const conversations: Conversation[] = [];
  const messages: Record<string, Message[]> = {};
  const people = new Map<string, Person>();
  const dropped: string[] = [];
  const failed: string[] = [];
  // Duplicate ids in one batch (overlapping pages, a re-listed thread) used to
  // produce duplicate conversations that disagreed with SQLite until relaunch.
  // Last copy wins, at the first copy's position.
  const unique = new Map<string, GmailThread>();
  for (const thread of threads) {
    if (!thread?.id) continue;
    unique.set(thread.id, thread);
  }
  for (const thread of unique.values()) {
    let mapped: ReturnType<typeof mapThread>;
    try {
      mapped = mapThread(thread, accountEmail, people, isPartial);
    } catch (error) {
      // One poison thread must not fail the whole poll identically forever.
      console.log(
        `[z8l] map: parking unreadable thread ${thread.id}:`,
        error instanceof Error ? error.message : error,
      );
      failed.push(thread.id);
      continue;
    }
    if (!mapped) {
      dropped.push(stableUuid("thread", accountEmail, thread.id));
      continue;
    }
    conversations.push(mapped.conversation);
    messages[mapped.conversation.id] = mapped.messages;
  }
  return {
    conversations,
    messages,
    people: [...people.values()],
    droppedConversationIDs: dropped,
    failedThreadIDs: failed,
  };
}

function isHubSpotLoggingBccEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith("@bcc.hubspot.com");
}

/**
 * A message's date, isolated from malformed values. A non-numeric or
 * out-of-range `internalDate` used to throw in `toISOString()` outside any
 * per-thread guard, failing every poll identically forever. Fall back to the
 * Date header, then epoch (stable, sorts first) — never "now", which pinned
 * the thread to the top and moved on every remap.
 */
export function messageSentAtMs(
  gmail: Pick<GmailMessage, "internalDate">,
  headers?: Record<string, string>,
  now = Date.now(),
): number {
  const raw = Number(gmail.internalDate);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 8_640_000_000_000_000) {
    // internalDate is Gmail's receipt time; far-future values are corrupt
    // and would pin the thread above all real mail.
    return raw > now + 48 * 60 * 60 * 1000 ? now : raw;
  }
  const header = headers?.date ? Date.parse(headers.date) : NaN;
  if (Number.isFinite(header) && header >= 0) return Math.min(header, now + 48 * 60 * 60 * 1000);
  return 0;
}

function mapThread(
  thread: GmailThread,
  accountEmail: string,
  people: Map<string, Person>,
  isPartial: boolean,
): { conversation: Conversation; messages: Message[] } | null {
  // Dedupe by message id (last copy wins), then chronological order with a
  // malformed date sorting first instead of poisoning the comparator.
  const byMessageId = new Map<string, GmailMessage>();
  for (const message of thread.messages ?? []) {
    if (message?.id) byMessageId.set(message.id, message);
  }
  const gmailMessages = [...byMessageId.values()].sort(
    (a, b) => messageSentAtMs(a) - messageSentAtMs(b),
  );
  if (gmailMessages.length === 0) return null;
  const conversationID = stableUuid("thread", accountEmail, thread.id);
  const mapped: Message[] = [];
  const participants = new Set<string>([accountEmail.toLowerCase()]);
  let subject = "";
  // Labels that describe the live thread. A trashed copy must not resurrect
  // its user labels / star / importance / unread onto a thread that also has
  // live messages; when every message is trashed, the trashed union is the
  // thread (Trash list still shows its labels and unread state).
  const anyLive = gmailMessages.some((message) => !(message.labelIds ?? []).includes("TRASH"));
  const liveLabels = new Set<string>();
  const allLabels = new Set<string>();

  for (const gmail of gmailMessages) {
    const headers = headerMap(gmail.payload);
    if (!subject) subject = headers.subject ?? "";
    const labels = new Set(gmail.labelIds ?? []);
    const sender = parseSender(headers.from ?? "");
    const to = parseList(headers.to ?? "");
    const cc = parseList(headers.cc ?? "");
    const bcc = parseList(headers.bcc ?? "");
    const replyTo = [...new Set(parseList(headers["reply-to"] ?? "").map((addr) => addr.email))];
    const account = accountEmail.toLowerCase();
    const isOutgoing = labels.has("SENT") || labels.has("DRAFT");
    // A From with no usable address keeps its name. Only the user's own sent mail falls back to the account.
    const fromEmail = sender?.email || (isOutgoing ? account : `unknown:${gmail.id}`);
    const fromName = sender?.name ? withoutVia(sender.name) : undefined;
    const hasListHeaders = Boolean(headers["list-id"] || headers["list-unsubscribe"]);
    const fromShared = sender?.email ? looksSharedSender(sender.email, sender.name, hasListHeaders) : false;
    if (sender?.email) remember({ name: sender.name || null, email: sender.email }, people, "header");
    for (const addr of [...to, ...cc, ...bcc]) remember(addr, people, "mention");
    const recipients = [...to, ...cc].map((addr) => addr.email);
    const bccEmails = bcc.map((addr) => addr.email);
    const toEmails = to.map((addr) => addr.email);
    const ccEmails = cc.map((addr) => addr.email);
    if (fromEmail.includes("@")) participants.add(fromEmail);
    for (const email of recipients) participants.add(email);
    const listId = headers["list-id"]?.trim();
    const deliveredTo = headers["delivered-to"]?.trim();
    const nameFields: Partial<Message> = {
      ...(fromName ? { fromName } : {}),
      ...(fromShared ? { fromShared: true } : {}),
      ...(isOutgoing && fromEmail !== account ? { fromSelf: true } : {}),
      ...(replyTo.length ? { replyTo } : {}),
      ...(toEmails.length ? { toEmails } : {}),
      ...(ccEmails.length ? { ccEmails } : {}),
      ...(bccEmails.length ? { bccEmails } : {}),
      ...(singleInReplyTo(headers["in-reply-to"]) ? { rfcInReplyTo: singleInReplyTo(headers["in-reply-to"]) } : {}),
      ...(listId ? { listId } : {}),
      ...(deliveredTo ? { deliveredTo } : {}),
    };
    for (const label of labels) {
      allLabels.add(label);
      if (!anyLive || !labels.has("TRASH")) liveLabels.add(label);
    }
    const sentAt = new Date(messageSentAtMs(gmail, headers)).toISOString();
    const isDraft = labels.has("DRAFT");
    if (labels.has("SENT") && !isDraft) {
      for (const email of recipients) {
        if (email === account || !email.includes("@")) continue;
        const person = people.get(email);
        if (person) noteEmailed(person, sentAt);
      }
    }
    const reaction = reactionInfo(gmail.payload, headers, gmail.snippet, isPartial);

    const invitePack = inviteFields(gmail, headers, accountEmail);

    if (isPartial) {
      const snippet = decodeHtmlEntities((gmail.snippet ?? "").replaceAll("\n", " ")).trim();
      mapped.push({
        id: stableUuid("msg", accountEmail, gmail.id),
        conversationID,
        from: fromEmail,
        ...nameFields,
        sentAt,
        body: snippet,
        recipientEmails: recipients,
        // A list-sync (metadata) payload has no parts, so this is []. A "files" fetch carries part names
        // and attachment ids, so attachment search can find the files without loading the whole message.
        attachments: collectAttachments(gmail.payload, gmail.id, accountEmail, new Set()),
        gmailMessageID: gmail.id,
        rfcMessageID: normalizeRfcMessageID(headers["message-id"]),
        isPartial: true,
        isDraft: isDraft || undefined,
        unread: labels.has("UNREAD"),
        unsubscribe: parseListUnsubscribe(headers["list-unsubscribe"], headers["list-unsubscribe-post"]),
        ...reaction,
        ...invitePack,
        ...notificationCardFields(invitePack, {
          from: headers.from ?? "",
          subject: headers.subject ?? "",
          body: gmail.snippet ?? "",
          snippet: gmail.snippet,
        }),
      });
      continue;
    }

    const prior = people.get(fromEmail);
    const clipped = clipMime(gmail.payload, {
      senderName: fromName || prior?.name,
      senderEmail: fromEmail,
      knownSignature: prior?.signatureText,
    });
    const cidData = collectCidData(gmail.payload);
    const bubbleRewritten = clipped.htmlBody
      ? rewriteCidImages(clipped.htmlBody, cidData)
      : { html: "", inlined: new Set<string>() };
    const rawRewritten = clipped.rawHtml
      ? rewriteCidImages(clipped.rawHtml, cidData)
      : { html: "", inlined: new Set<string>() };
    const inlined = new Set([...bubbleRewritten.inlined, ...rawRewritten.inlined]);
    const missingBody = bodyBehindAttachmentId(gmail.payload);
    const snippet = decodeHtmlEntities((gmail.snippet ?? "").replaceAll("\n", " ")).trim();
    mapped.push({
      id: stableUuid("msg", accountEmail, gmail.id),
      conversationID,
      from: fromEmail,
      ...nameFields,
      sentAt,
      body: clipped.body || snippet,
      recipientEmails: recipients,
      attachments: collectAttachments(gmail.payload, gmail.id, accountEmail, inlined),
      gmailMessageID: gmail.id,
      rfcMessageID: normalizeRfcMessageID(headers["message-id"]),
      quotedBody: clipped.quoted,
      signatureBody: clipped.signatureBody,
      // The letter is behind an attachmentId with no inline rendition: stay
      // partial so opening the thread refetches instead of showing empty
      // forever as a "complete" body.
      isPartial: missingBody,
      htmlBody: bubbleRewritten.html || clipped.htmlBody,
      rawHtmlBody: rawRewritten.html || clipped.rawHtml,
      isDraft: isDraft || undefined,
      unread: labels.has("UNREAD"),
      unsubscribe: parseListUnsubscribe(headers["list-unsubscribe"], headers["list-unsubscribe-post"]),
      ...reaction,
      ...invitePack,
      ...notificationCardFields(invitePack, {
        from: headers.from ?? "",
        subject: headers.subject ?? "",
        body: clipped.body,
        snippet: gmail.snippet,
        html: clipped.htmlBody || clipped.rawHtml,
      }),
    });
    if (clipped.signatureBody) {
      const person = people.get(fromEmail);
      if (person) {
        const profiled = applyingProfile(person, parseProfile(clipped.signatureBody, person.name, fromEmail), clipped.signatureBody, {
          isSelf: fromEmail === account,
        });
        // A name from a signature is a guess. It only fills in a name that came from a weaker source.
        const source = nameSourceOf(person);
        const next: Person =
          profiled.name !== person.name && NAME_RANK[source] > NAME_RANK.signature
            ? { ...profiled, name: person.name, initials: person.initials }
            : profiled.name !== person.name
              ? { ...profiled, nameSource: "signature" }
              : profiled;
        people.set(fromEmail, next);
      }
    }
  }

  const last = mapped.at(-1);
  const mailbox = threadMailboxFromMessageLabels(gmailMessages.map((message) => message.labelIds));
  if (!last || !mailbox) return null;
  // The tab comes from the latest INBOX message. Deriving it from the latest
  // message overall meant a sent reply (no category) re-tabbed a Promotions
  // thread to Primary, where the Primary prefix then hid it from every tab.
  // Drafts and trashed copies never decide the tab.
  const tabMessage =
    [...gmailMessages].reverse().find((message) => {
      const labels = message.labelIds ?? [];
      return labels.includes("INBOX") && !labels.includes("DRAFT") && !labels.includes("TRASH");
    }) ??
    [...gmailMessages].reverse().find((message) => {
      const labels = message.labelIds ?? [];
      return !labels.includes("DRAFT") && !labels.includes("TRASH");
    }) ??
    gmailMessages.at(-1);
  const latestLabels = new Set(tabMessage?.labelIds ?? []);
  // Unread from live messages only (all of them, when all are trashed).
  const liveMapped = mapped.filter(
    (_message, index) => !anyLive || !(gmailMessages[index]?.labelIds ?? []).includes("TRASH"),
  );
  const unread = threadUnreadWithoutReactions(
    liveMapped,
    liveMapped.some((message) => message.unread),
  );
  const lastVisible = [...mapped].reverse().find((message) => !isHiddenReaction(message, mapped)) ?? last;
  const conversation: Conversation = withMessageFace(
    {
      id: conversationID,
      accountID: accountEmail,
      mailbox,
      inboxTab: inboxTabFromLatest(latestLabels, mailbox),
      subject,
      participantEmails: [...participants].filter((email) => !isHubSpotLoggingBccEmail(email)),
      lastMessageAt: lastVisible.sentAt,
      unread,
      localTitle: null,
      pinnedAt: null,
      gmailThreadID: thread.id,
      userLabelIDs: userLabelIDs(liveLabels),
      starred: liveLabels.has("STARRED"),
      important: liveLabels.has("IMPORTANT"),
      // Dual-mailbox membership the single `mailbox` cannot express. Runtime
      // extras (not on Conversation) so admitToPrefixes can also admit the
      // thread to the Spam/Trash prefixes Gmail lists it under.
      ...(mailbox !== "spam" && allLabels.has("SPAM") ? { inSpam: true } : {}),
      ...(mailbox !== "trash" && allLabels.has("TRASH") ? { inTrash: true } : {}),
    } as Conversation,
    mapped,
  );
  return { conversation, messages: mapped };
}


/**
 * Reaction info for one Gmail message. Full and "files" fetches show the reaction part; a metadata
 * sync has no parts, so Gmail's fallback text in the snippet stands in, with an In-Reply-To.
 */
function reactionInfo(
  payload: GmailPayload | undefined,
  headers: Record<string, string>,
  snippet: string | undefined,
  isPartial: boolean,
): Pick<Message, "reaction"> {
  const info: NonNullable<Message["reaction"]> = {};
  const target = singleInReplyTo(headers["in-reply-to"]);
  const partsKnown = !isPartial || Boolean(payload?.parts?.length);
  let emoji: string | null = null;
  if (partsKnown && hasReactionPartType(payload)) {
    emoji = findReactionEmoji(payload) ?? (payload?.parts?.length && !payload.body?.data ? snippetLooksLikeReaction(decodeHtmlEntities((snippet ?? "").replaceAll("\n", " "))) : null);
  } else if (!partsKnown && target) {
    emoji = snippetLooksLikeReaction(decodeHtmlEntities((snippet ?? "").replaceAll("\n", " ")));
  }
  if (emoji) {
    info.emoji = emoji;
    if (target) info.to = target;
  }
  if (headers["list-id"]) info.list = true;
  const sentTo = new Set(
    [...parseList(headers.to ?? ""), ...parseList(headers.cc ?? "")].map((addr) => addr.email.toLowerCase()),
  );
  if (sentTo.size) info.sentTo = sentTo.size;
  return Object.keys(info).length ? { reaction: info } : {};
}

/** A reaction email never makes the thread unread. If only reactions are unread, the thread is read. */
export function threadUnreadWithoutReactions(messages: Message[], unread: boolean): boolean {
  if (!unread) return false;
  const unreadMessages = messages.filter((message) => message.unread);
  if (!unreadMessages.length) return unread;
  return unreadMessages.some((message) => !isHiddenReaction(message, messages));
}

/** A reaction email that points at a message in the same thread is shown as a chip, not a bubble. */
export function isHiddenReaction(message: Message, thread: readonly Message[]): boolean {
  const to = message.reaction?.emoji ? message.reaction.to : undefined;
  if (!to) return false;
  return thread.some((other) => other !== message && other.rfcMessageID && other.rfcMessageID === to && !other.reaction?.emoji);
}

export function accountFromProfile(
  email: string,
  name: string,
  selfEmails?: string[],
): {
  email: string;
  displayName: string;
  color: PersonColor;
  selfEmails?: string[];
} {
  return {
    email,
    displayName: name || email.split("@")[0] || email,
    color: hashedColor(email),
    ...(selfEmails?.length ? { selfEmails } : {}),
  };
}
