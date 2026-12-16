/** Split Gmail/Outlook quoted history, signatures, and legal banners from bubble HTML. */

import { BoundedCache } from "./boundedCache.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";

export type PeelHints = {
  senderName?: string;
  senderEmail?: string;
  knownSignature?: string;
  /** Default true. Find-in-signature leaves the sig in the bubble. */
  peelSignature?: boolean;
};

export type PeeledEmail = {
  visibleHtml: string;
  quotedHtml: string;
  visibleText: string;
  quotedText: string;
  signature: string;
};

const WEEKDAY = "Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?";

const OUTLOOK_FROM_SENT = new RegExp(
  `\\bFrom:\\s+\\S[\\s\\S]{0,200}?\\bSent:\\s+(?:${WEEKDAY})\\b`,
  "i",
);

const MIN_VISIBLE = 8;

/** Gmail often flattens "On Sat, Dec 5, 2026 … wrote:" onto the reply line. */
const INLINE_WROTE = new RegExp(
  `\\bOn\\s+(?:${WEEKDAY}),?\\s+\\S[^\\n]{0,160}?(?:\\d{4}|<[^>\\s]+@[^>\\s]+>)[^\\n]{0,160}?\\s+wrote:`,
  "i",
);

const peelCache = new BoundedCache<string, { source: string; value: PeeledEmail }>(400);

/** Peeling parses and scans the whole body, so a result is remembered per source and hints. Treat it as read-only. */
export function peelEmail(source: string, hints: PeelHints = {}): PeeledEmail {
  const key = `${hints.senderName ?? ""}\u0001${hints.senderEmail ?? ""}\u0001${hints.knownSignature ?? ""}\u0001${hints.peelSignature === false ? 0 : 1}\u0001${source.length}\u0001${source.slice(0, 64)}`;
  const hit = peelCache.get(key);
  if (hit && hit.source === source) return hit.value;
  const value = peelEmailUncached(source, hints);
  peelCache.set(key, { source, value });
  return value;
}

function peelEmailUncached(source: string, hints: PeelHints = {}): PeeledEmail {
  const raw = normalize(source);
  if (!raw.trim()) {
    return { visibleHtml: "", quotedHtml: "", visibleText: "", quotedText: "", signature: "" };
  }

  const peelSig = hints.peelSignature !== false;

  if (looksLikeHtml(raw)) {
    let { visible: visibleHtml, quoted: quotedHtml } = splitHtmlWithPlainFallback(raw);
    visibleHtml = stripLeadingCautionHtml(visibleHtml);
    visibleHtml = stripTrailingLegalHtml(visibleHtml);

    let htmlSignature = "";
    if (peelSig) {
      const marked = peelHtmlSignature(visibleHtml);
      visibleHtml = marked.visible;
      htmlSignature = marked.signature;
    }

    let visibleText = tidy(stripLegalAndBanners(htmlToText(visibleHtml)));
    let signature = "";
    if (peelSig) {
      const taught = hints.knownSignature?.trim() ?? "";
      const peeled = peelPlainSignature(visibleText, {
        senderName: hints.senderName,
        senderEmail: hints.senderEmail,
        knownSignature: taught,
      });
      if (peeled.signature) {
        if (!peeled.body.trim()) {
          visibleHtml = "";
          visibleText = "";
        } else {
          const cut = indexOfPlainText(signatureNeedle(peeled.signature), visibleHtml);
          if (cut > 0 && htmlToText(visibleHtml.slice(0, cut)).trim().length >= MIN_VISIBLE) {
            visibleHtml = visibleHtml.slice(0, cut);
          }
          visibleText = tidy(peeled.body);
        }
        signature = peeled.signature;
      }
    }

    visibleText = tidy(stripLegalAndBanners(htmlToText(visibleHtml) || visibleText));
    const quotedText = tidy(stripLegalAndBanners(htmlToText(quotedHtml)));
    signature = joinSignatures([htmlToText(htmlSignature), signature]);

    return {
      visibleHtml,
      quotedHtml,
      visibleText,
      quotedText,
      signature,
    };
  }

  const split = splitPlainQuote(decodeHtmlEntities(raw));
  const cleanedVisible = tidy(stripLegalAndBanners(split.visible));
  const peeled = peelSig
    ? peelPlainSignature(cleanedVisible, hints)
    : { body: cleanedVisible, signature: "" };
  const visibleText = tidy(stripLegalAndBanners(peeled.body));
  const quotedText = tidy(stripLegalAndBanners(split.quoted));
  return {
    visibleHtml: "",
    quotedHtml: "",
    visibleText,
    quotedText,
    signature: tidy(peeled.signature),
  };
}

export function splitHtmlQuote(html: string): { visible: string; quoted: string } {
  let earliest = -1;
  const consider = (idx: number) => {
    if (idx >= 0 && (earliest < 0 || idx < earliest)) earliest = idx;
  };

  for (const pattern of HTML_QUOTE_MARKERS) {
    consider(html.search(pattern));
  }

  const blockquote = html.search(/<blockquote\b/i);
  if (blockquote >= 0) consider(blockquote);

  consider(outlookHorizontalRuleCut(html));
  consider(outlookFromHeaderCut(html));
  consider(outlookBorderLeftCut(html));
  consider(html.search(/-----Original Message-----/i));
  consider(html.search(/Begin forwarded message:/i));
  consider(html.search(/[-–—_]{2,}.{0,20}forwarded message/i));

  if (earliest < 0) return { visible: html, quoted: "" };
  const start = tagStartBefore(html, earliest);
  const visible = html.slice(0, start);
  const quoted = html.slice(start);
  if (visibleTextLength(visible) < MIN_VISIBLE) return { visible: html, quoted: "" };
  return { visible, quoted };
}

export function splitPlainQuote(text: string): { visible: string; quoted: string } {
  const source = normalize(text);
  const lines = source.split("\n");
  let cut = lines.length;
  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index]?.trim() ?? "";
    if (isSeparatorLine(trimmed) || isOriginalMessageLine(trimmed) || isOnWrote(trimmed)) {
      cut = index;
      break;
    }
    if (looksLikeOutlookHeaders(lines, index)) {
      cut = index;
      break;
    }
    if (index + 1 < lines.length) {
      const combined = `${trimmed} ${(lines[index + 1] ?? "").trim()}`;
      if (isOnWrote(combined)) {
        cut = index;
        break;
      }
    }
  }
  if (cut >= lines.length) return inlineWroteCut(source) ?? { visible: source, quoted: "" };
  const visible = lines.slice(0, cut).join("\n");
  const quoted = lines.slice(cut).join("\n");
  const visibleText = visible.trim();
  if (visibleText.length < MIN_VISIBLE) {
    const cutLine = (lines[cut] ?? "").trim();
    if (isOriginalMessageLine(cutLine) || isSeparatorLine(cutLine)) {
      return { visible: visibleText, quoted };
    }
    return { visible: source, quoted: "" };
  }
  return { visible, quoted };
}

/** Drop cautions, legal footers, and signatures. Leave quoted replies in place. */
export function peelDisplayChrome(html: string, hints: PeelHints = {}): string {
  let visible = stripLeadingCautionHtml(html);
  visible = stripTrailingLegalHtml(visible);
  if (hints.peelSignature === false) return visible;
  visible = peelHtmlSignature(visible).visible;
  const peeled = peelPlainSignature(stripLegalAndBanners(htmlToText(visible)), hints);
  if (peeled.signature) {
    if (!peeled.body.trim()) return "";
    const cut = indexOfPlainText(signatureNeedle(peeled.signature), visible);
    if (cut > 0 && htmlToText(visible.slice(0, cut)).trim().length >= MIN_VISIBLE) {
      visible = visible.slice(0, cut);
    }
  }
  return stripTrailingLegalHtml(visible);
}

export function peelHtmlSignature(html: string): { visible: string; signature: string } {
  const markers = [
    "z8l-signature",
    "gmail_signature",
    "moz-signature",
    "apple-mail-signature",
    'id="Signature"',
    "id='Signature'",
    "id=Signature",
  ];
  let earliest = -1;
  const lower = html.toLowerCase();
  const consider = (idx: number) => {
    if (idx < 0) return;
    const start = tagStartBefore(html, idx);
    if (earliest < 0 || start < earliest) earliest = start;
  };
  for (const marker of markers) consider(lower.indexOf(marker.toLowerCase()));
  // Gmail prefixes an Outlook id on forward: id="m_-768...Signature".
  const prefixed = /\bid\s*=\s*(?:"[^"]*signature"|'[^']*signature')/gi;
  let match: RegExpExecArray | null;
  while ((match = prefixed.exec(html))) consider(match.index);
  if (earliest < 0) return { visible: html, signature: "" };
  const visible = html.slice(0, earliest);
  const signature = html.slice(earliest);
  if (visibleTextLength(visible) < MIN_VISIBLE && !/z8l-signature/i.test(signature)) {
    return { visible: html, signature: "" };
  }
  return { visible, signature };
}

export function peelPlainSignature(
  text: string,
  hints: PeelHints = {},
): { body: string; signature: string } {
  const taught = hints.knownSignature?.trim() ?? "";
  if (taught.length >= 12) {
    const taughtPeel = peelTaughtSignature(text, taught);
    if (taughtPeel) return taughtPeel;
  }

  const senderName = hints.senderName ?? "";
  const senderEmail = hints.senderEmail ?? "";
  const lines = expandInlineSignatures(
    reflowSignatureLines(normalize(text).split("\n")),
    senderName,
    senderEmail,
  );
  const dash = peelDashSignature(lines);
  if (dash) return dash;

  let start = lines.length;
  let seenAnchor = false;
  let decorations = 0;
  let gap = false;
  for (let index = lines.length - 1; index >= 0; index--) {
    const trimmed = (lines[index] ?? "").trim();
    if (!trimmed) {
      if (!seenAnchor) continue;
      if (gap) break;
      gap = true;
      continue;
    }
    const role = lineRole(trimmed, senderName, senderEmail);
    if (role === "anchor") {
      seenAnchor = true;
      start = index;
      decorations = 0;
      gap = false;
      continue;
    }
    if (!seenAnchor || role === "body") break;
    if (gap && role !== "closing") break;
    if (role === "closing") {
      start = index;
      decorations = 0;
      gap = false;
      continue;
    }
    if (role === "decoration" && decorations < 3) {
      start = index;
      decorations += 1;
      gap = false;
      continue;
    }
    break;
  }

  if (!seenAnchor || start >= lines.length) return { body: text.trim(), signature: "" };
  const body = lines.slice(0, start).join("\n").trim();
  const signature = lines.slice(start).join("\n").trim();
  if (!signature) return { body: text.trim(), signature: "" };
  return { body, signature };
}

/** A contact block glued onto the last sentence. "Thanks! Jane Doe jane@co.com (509) 555-1212". */
function expandInlineSignatures(lines: string[], senderName: string, senderEmail: string): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const split = splitInlineSignature(line, senderName, senderEmail);
    if (split) out.push(split[0], split[1]);
    else out.push(line);
  }
  return out;
}

function splitInlineSignature(
  line: string,
  senderName: string,
  senderEmail: string,
): [string, string] | null {
  const trimmed = line.trim();
  if (trimmed.length < 24) return null;
  const cuts: number[] = [];
  const name = senderName.trim();
  if (name.length >= 5 && !name.includes("@")) {
    const idx = trimmed.toLowerCase().indexOf(name.toLowerCase());
    if (idx > 0) cuts.push(idx);
  }
  const emailMatch = trimmed.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailMatch?.index && emailMatch.index > 0) cuts.push(emailMatch.index);
  const phoneMatch = trimmed.match(/(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/);
  if (phoneMatch?.index && phoneMatch.index > 0) cuts.push(phoneMatch.index);
  const nameCut = name.length >= 5 && !name.includes("@") ? trimmed.toLowerCase().indexOf(name.toLowerCase()) : -1;
  const ordered = [
    ...(nameCut > 0 ? [nameCut] : []),
    ...cuts.filter((index) => index !== nameCut).sort((a, b) => b - a),
  ];
  for (const cut of ordered) {
    const head = trimmed.slice(0, cut).trim();
    const tail = trimmed.slice(cut).trim();
    if (head.length < 2 || tail.length < 12) continue;
    if (!inlineTailIsSignature(tail, senderName, senderEmail)) continue;
    return [head, tail];
  }
  return null;
}

function inlineTailIsSignature(tail: string, senderName: string, senderEmail: string): boolean {
  const hasEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(tail);
  const hasPhone = /(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/.test(tail);
  const name = senderName.trim().toLowerCase();
  const hasName = name.length >= 5 && !name.includes("@") && tail.toLowerCase().includes(name);
  if (Number(hasEmail) + Number(hasPhone) + Number(hasName) < 2) return false;
  const senderEmailHit = senderEmail.trim();
  let rest = tail;
  if (hasName) rest = rest.replace(new RegExp(escapeRegExp(senderName.trim()), "i"), "");
  rest = rest.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "");
  rest = rest.replace(/(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/g, "");
  if (senderEmailHit) rest = rest.replace(new RegExp(escapeRegExp(senderEmailHit), "i"), "");
  return !looksLikeSentence(rest.trim());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stripLegalAndBanners(text: string): string {
  let value = normalize(text);
  const lead = leadingCautionLength(value);
  if (lead > 0) value = value.slice(lead);
  const legal = trailingLegalStart(value);
  if (legal > 0) value = value.slice(0, legal);
  return value.trim();
}

export function htmlToText(html: string): string {
  let value = html.length > 200_000 ? html.slice(0, 200_000) : html;
  value = value.replace(/<script[\s\S]*?<\/script>/gi, "");
  value = value.replace(/<style[\s\S]*?<\/style>/gi, "");
  value = value.replace(/<br\s*\/?>/gi, "\n");
  value = value.replace(/<\/p>/gi, "\n");
  value = value.replace(/<\/div>/gi, "\n");
  value = value.replace(/<\/tr>/gi, "\n");
  value = value.replace(/<\/li>/gi, "\n");
  value = value.replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(value).replace(/\u00a0/g, " ");
}

export function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

const HTML_QUOTE_MARKERS = [
  /class\s*=\s*["'][^"']*gmail_quote/i,
  /class\s*=\s*["'][^"']*gmail_attr/i,
  /class\s*=\s*["'][^"']*gmail_quote_container/i,
  /id\s*=\s*["']?divRplyFwdMsg/i,
  /id\s*=\s*["']?appendonsend/i,
  /class\s*=\s*["'][^"']*yahoo_quoted/i,
  /OutlookMessageHeader/i,
];

function splitHtmlWithPlainFallback(html: string): { visible: string; quoted: string } {
  let { visible, quoted } = splitHtmlQuote(html);
  const plainSplit = splitPlainQuote(tidy(htmlToText(visible)));
  if (!plainSplit.quoted.trim()) return { visible, quoted };
  const needle = firstDistinctLine(plainSplit.quoted);
  if (!needle) return { visible, quoted };
  const cut = indexOfPlainText(needle, visible);
  if (cut < 0) return { visible, quoted };
  if (htmlToText(visible.slice(0, cut)).trim().length < MIN_VISIBLE) return { visible, quoted };
  return { visible: visible.slice(0, cut), quoted: visible.slice(cut) + quoted };
}

function stripLeadingCautionHtml(html: string): string {
  const text = htmlToText(html);
  const lead = leadingCautionLength(text);
  if (lead <= 0) return html;
  const rest = text.slice(lead).trim();
  const needle = firstDistinctLine(rest);
  if (!needle) return html;
  const cut = indexOfPlainText(needle, html);
  if (cut <= 0) return html;
  return html.slice(cut);
}

function stripTrailingLegalHtml(html: string): string {
  const text = htmlToText(html);
  const legal = trailingLegalStart(text);
  if (legal <= 0) return html;
  const needle = firstDistinctLine(text.slice(legal));
  if (!needle) return html;
  const cut = indexOfPlainText(needle, html);
  if (cut <= 0) return html;
  if (htmlToText(html.slice(0, cut)).trim().length < MIN_VISIBLE) return html;
  return html.slice(0, cut);
}

function leadingCautionLength(text: string): number {
  const match = text.match(
    /^(?:\s*(?:CAUTION:\s*)?This e-?mail originated from outside[^\n]*(?:\n[^\n]*(?:do not click|unless you recognize|know the content is safe)[^\n]*)?\n*)/i,
  );
  if (!match) return 0;
  const chunk = match[0];
  if (!/originated from outside/i.test(chunk)) return 0;
  return chunk.length;
}

function trailingLegalStart(text: string): number {
  let cut = -1;
  const consider = (idx: number) => {
    if (idx > 0 && (cut < 0 || idx < cut)) cut = idx;
  };
  consider(text.search(/NOTICE:\s*Pursuant to the Electronic Communications Privacy Act/i));
  consider(text.search(/NOTICE:\s*This communication[\s\S]{0,160}?(confidential|privileged)/i));
  consider(text.search(/CONFIDENTIALITY NOTICE\s*:/i));
  consider(text.search(/The information contained in this communication[\s\S]{0,80}confidential/i));
  consider(text.search(/This e-?mail has been scanned for viruses/i));
  consider(text.search(/(?:^|\n)\s*disclaimer\s*(?:\n|$)/i));
  consider(text.search(/This e-?mail and any files transmitted with it are confidential/i));
  consider(text.search(/IMPORTANT:\s*This e-?mail may discuss privileged/i));
  consider(text.search(/\bNOTE:\s*This (?:e-?mail|email|message)[\s\S]{0,900}?(confidential|attorney-client|privileged)/i));
  consider(text.search(/Electronic Communications Privacy Act[,\s]+18\s*U\.?S\.?C/i));
  consider(text.search(/(?:\n)\s*(?:CAUTION:\s*)?This e-?mail originated from outside/i));
  return cut;
}

function outlookFromHeaderCut(html: string): number {
  const patterns = [
    /<(?:b|strong)[^>]*>\s*(?:<span[^>]*>\s*)?From:\s*(?:<\/span>\s*)?<\/(?:b|strong)>/i,
    /<(?:b|strong|span)[^>]*>\s*From:\s*<\/(?:b|strong|span)>/i,
  ];
  for (const re of patterns) {
    const match = html.search(re);
    if (match < 0) continue;
    const window = html.slice(match, match + 900).toLowerCase();
    if (!(window.includes("sent:") || window.includes("date:"))) continue;
    if (!(window.includes("to:") || window.includes("subject:"))) continue;
    return expandToOutlookWrapper(html, tagStartBefore(html, match));
  }
  const plain = html.search(OUTLOOK_FROM_SENT);
  if (plain > 0 && visibleTextLength(html.slice(0, plain)) >= MIN_VISIBLE) {
    return tagStartBefore(html, plain);
  }
  return -1;
}

function outlookHorizontalRuleCut(html: string): number {
  const re = /<hr\b/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const window = html.slice(match.index, match.index + 900).toLowerCase();
    if (window.includes("from:") && (window.includes("sent:") || window.includes("date:"))) {
      return match.index;
    }
  }
  return -1;
}

function outlookBorderLeftCut(html: string): number {
  const re = /<div[^>]*style=["'][^"']*border-left[^"']*["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    if (match.index < 40) continue;
    const window = html.slice(match.index, match.index + 700).toLowerCase();
    if (window.includes("from:") && (window.includes("sent:") || window.includes("wrote:") || window.includes("date:"))) {
      return match.index;
    }
  }
  return -1;
}

function expandToOutlookWrapper(html: string, index: number): number {
  const from = Math.max(0, index - 500);
  const lookback = html.slice(from, index);
  const lastDiv = lookback.toLowerCase().lastIndexOf("<div");
  if (lastDiv < 0) return index;
  const tagEnd = lookback.indexOf(">", lastDiv);
  if (tagEnd < 0) return index;
  const tag = lookback.slice(lastDiv, tagEnd + 1);
  if (!/border/i.test(tag)) return index;
  const between = lookback.slice(tagEnd + 1);
  if (/<div\b/i.test(between)) return index;
  return from + lastDiv;
}

function looksLikeOutlookHeaders(lines: string[], index: number): boolean {
  const trimmed = (lines[index] ?? "").trim();
  if (!trimmed.toLowerCase().startsWith("from:")) return false;
  const window = lines.slice(index, index + 7).join("\n").toLowerCase();
  const hasSent = window.includes("sent:") || window.includes("date:");
  const hasRest = window.includes("to:") || window.includes("subject:");
  return hasSent && hasRest;
}

function isSeparatorLine(line: string): boolean {
  const compact = line.replace(/\s+/g, "");
  if (compact.length < 8) return false;
  return [...compact].every((ch) => ch === "_" || ch === "-" || ch === "—" || ch === "–");
}

function isOriginalMessageLine(line: string): boolean {
  const core = markerCore(line);
  return core === "original message" || core === "begin forwarded message:" || core === "forwarded message";
}

function markerCore(line: string): string {
  return line
    .trim()
    .toLowerCase()
    .replace(/[^a-z:\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Turn a flattened Gmail quote into an attribution, the replied message, and the signature. */
export function presentQuoted(plain: string, rawHtml?: string): string {
  const html = rawHtml?.trim() ?? "";
  if (html && looksLikeHtml(html)) {
    const built = quotedPlainFromHtml(html);
    if (built) return built;
  }
  return formatFlatQuote(plain);
}

function quotedPlainFromHtml(html: string): string {
  const signature = peelHtmlSignature(html);
  const split = splitHtmlQuote(signature.visible);
  const quote = tightenBlock(htmlToText(split.quoted));
  const sig = tightenBlock(htmlToText(signature.signature).replace(/^--\s*/, ""));
  if (!quote) return "";
  if (!sig) return formatFlatQuote(quote);
  return `${formatFlatQuote(quote)}\n\n--\n${sig}`;
}

function tightenBlock(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function formatFlatQuote(text: string): string {
  let value = text.replace(/\r\n/g, "\n").replace(/\u00a0/g, " ").trim();
  if (!value) return "";
  value = value.replace(new RegExp(`([^\\n])\\s+(${INLINE_WROTE.source})`, "i"), "$1\n\n$2");
  value = value.replace(/wrote:[ \t]*\n*/gi, "wrote:\n");
  value = value.replace(/([^\n])\s+--\s+/g, "$1\n\n--\n");
  value = value.replace(/([^\n])\s+((?:phone|email|tel|mobile|cell)\s*:)/gi, "$1\n$2");
  return value.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function inlineWroteCut(text: string): { visible: string; quoted: string } | null {
  const match = INLINE_WROTE.exec(text);
  if (!match || match.index <= 0) return null;
  const visible = text.slice(0, match.index).trim();
  if (!visible) return null;
  return { visible, quoted: text.slice(match.index).trim() };
}

function isOnWrote(line: string): boolean {
  const folded = line.trim();
  if (!/wrote:/i.test(folded)) return false;
  return /^On .{8,240}wrote:\s*$/i.test(folded);
}

function peelDashSignature(lines: string[]): { body: string; signature: string } | null {
  let sig = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === "-- " || lines[i] === "--") {
      sig = i;
      break;
    }
  }
  if (sig <= 0 || sig < (lines.length * 2) / 3) return null;
  const body = lines.slice(0, sig).join("\n").trim();
  const signature = lines.slice(sig + 1).join("\n").trim();
  if (body.length < MIN_VISIBLE) return null;
  return { body, signature };
}

function peelTaughtSignature(text: string, known: string): { body: string; signature: string } | null {
  const compact = compactForMatch(known);
  if (compact.length < 12) return null;
  const cut = lastIndexOfCompact(compact, text, false);
  if (cut < 0) return null;
  const body = text.slice(0, cut).trim();
  const signature = text.slice(cut).trim();
  if (body.length < MIN_VISIBLE || signature.length < 12) return null;
  return { body, signature };
}

type LineRole = "anchor" | "closing" | "decoration" | "body";

/** What a line can do at the bottom of a message. Only an anchor can start a signature. */
function lineRole(line: string, senderName: string, senderEmail: string): LineRole {
  if (isDeviceFooter(line) || isSignatureFooter(line) || isSlogan(line)) return "anchor";
  if (isClosing(line)) return "closing";
  if (isSectionHeading(line)) return "body";
  if (isPhone(line) || isSignatureWebsite(line) || isAddress(line) || isCompactSignatureLine(line)) return "anchor";
  if (namesMatch(line, senderName) || isTitle(line) || isLocationList(line) || isOfficeLabel(line)) return "anchor";
  if (isEmailLine(line, senderEmail)) return "anchor";
  if (looksLikeSentence(line)) return "body";
  if (line.length <= 80 && !line.includes("?")) return "decoration";
  return "body";
}

/** "Upcoming PTO:" is a section the sender wrote. Office and slogan labels are not. */
function isSectionHeading(line: string): boolean {
  if (!/:\s*$/.test(line)) return false;
  if (isSlogan(line) || isOfficeLabel(line) || isLocationList(line)) return false;
  return line.length <= 60;
}

function isCompactSignatureLine(line: string): boolean {
  if (/^https?:\/\//i.test(line.trim())) return false;
  const parts = line.includes("//")
    ? line.split(/\s*\/\/\s*/).map((part) => part.trim()).filter(Boolean)
    : /\s\/\s/.test(line)
      ? line.split(/\s\/\s/).map((part) => part.trim()).filter(Boolean)
      : [];
  if (parts.length < 2) return false;
  if (parts.length >= 3 && parts.every((part) => part.length <= 40 && part.split(/\s+/).length <= 6)) return true;
  return parts.some((part) => isPhone(part) || isTitle(part) || looksLikePersonName(part) || isWebsite(part) || isEmailLine(part, ""));
}

/** Word puts a signature's "//" and "|" on their own lines. Glue those back together before scoring. */
function reflowSignatureLines(lines: string[]): string[] {
  const out: string[] = [];
  const previous = () => (out.length && out[out.length - 1] !== "" ? out[out.length - 1] : "");
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      out.push("");
      continue;
    }
    const prior = previous();
    if (/^(?:\/\/+|\|+|\/+)$/.test(line)) {
      if (prior) out[out.length - 1] = `${prior} ${line}`.trim();
      else out.push(line);
      continue;
    }
    if (prior && (/(?:\/\/|\|)\s*$/.test(prior) || /^(?:mission|core values|connect with)\s*:?\s*$/i.test(prior) || /^[|/]/.test(line))) {
      out[out.length - 1] = `${prior} ${line}`.trim();
      continue;
    }
    out.push(line);
  }
  return out;
}

/** A sign-off line that is a sentence, so a plain length check would leave the signature in the body. */
function isSignatureFooter(line: string): boolean {
  const folded = line.toLowerCase();
  if (/consider the environment before printing/.test(folded)) return true;
  if (/please experience our video|watch (?:our )?video at\b/.test(folded)) return true;
  if (/\b(?:we['’]?re|we are) hiring\b|\bcareers page\b/.test(folded)) return true;
  if (/^important:\s*this e-?mail\b/.test(folded)) return true;
  if (/^confidentiality notice\b/.test(folded)) return true;
  if (/^(?:copyright|\u00a9|©)\b/.test(folded) || folded.startsWith("©")) return true;
  if (line.length <= 80 && /\bunsubscribe\b|\bemail preferences\b|\bprivacy policy\b/.test(folded)) return true;
  return false;
}

function isSlogan(line: string): boolean {
  return /^(mission|core values|our values|connect with us|follow us|find us)\b/i.test(line.trim());
}

function isPhone(line: string): boolean {
  if (line.split(/\s+/).length > 8) return false;
  const digits = line.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return false;
  const folded = line.toLowerCase();
  if (/privacy act|u\.?s\.?c\.?|notice:|confidential/i.test(folded)) return false;
  if (/(tel|phone|mobile|cell)\b/.test(folded) || folded.startsWith("m:") || folded.startsWith("o:")) return true;
  return /[()\-+.]/.test(line);
}

/** A bare company site. A long shared link stays in the message. */
function isSignatureWebsite(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (/^https?:\/\//.test(folded) && folded.length > 48) return false;
  return isWebsite(line);
}

function isWebsite(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (folded.startsWith("http://") || folded.startsWith("https://") || folded.startsWith("www.")) return true;
  return /^[a-z0-9.-]+\.(com|org|net|io|co|ai|app|us|biz|edu)(\/[^\s]*)?$/.test(folded);
}

function isEmailLine(line: string, senderEmail: string): boolean {
  if (line.split(/\s+/).length > 6) return false;
  const match = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (!match) return false;
  return match[0].toLowerCase() === senderEmail.toLowerCase() || line.split(/\s+/).length <= 4;
}

function isAddress(line: string): boolean {
  if (/\d+.+\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|suite|ste|fl|floor|apt|unit)\b/i.test(line)) {
    return true;
  }
  return /^[A-Za-z .'-]+,\s*([A-Z]{2}|[A-Za-z .']+)\s+\d{5}(-\d{4})?$/.test(line);
}

function isLocationList(line: string): boolean {
  if (/https?:|www\.|[?=&]/i.test(line)) return false;
  const folded = line.toLowerCase().trim();
  if (folded.startsWith("offices:") || folded.startsWith("locations:") || folded.startsWith("office locations")) {
    return true;
  }
  const parts = line.split(/\s*(?:\||\/)\s*/).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 3) return false;
  return parts.every((part) => part.length >= 1 && part.length <= 40 && part.split(/\s+/).length <= 5);
}

function isOfficeLabel(line: string): boolean {
  const folded = line.toLowerCase().replace(/^[:\s]+|[:\s]+$/g, "");
  return (
    folded === "corporate office" ||
    folded === "head office" ||
    folded === "main office" ||
    folded === "mailing address" ||
    folded === "headquarters" ||
    folded.startsWith("corporate office")
  );
}

function isTitle(line: string): boolean {
  const folded = line.toLowerCase();
  const keywords = [
    "ceo",
    "cto",
    "cfo",
    "coo",
    "founder",
    "co-founder",
    "president",
    "director",
    "manager",
    "engineer",
    "designer",
    "partner",
    "principal",
    "counsel",
    "attorney",
    "analyst",
    "specialist",
    "coordinator",
    "estimator",
    "consultant",
    "architect",
    "lead",
    "head of",
    "vp ",
    "vice president",
    "managing",
    "officer",
  ];
  return keywords.some((word) => folded.includes(word)) && line.length <= 60 && !looksLikeSentence(line);
}

function looksLikePersonName(line: string): boolean {
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 5 || line.length > 48 || /\d/.test(line)) return false;
  if (looksLikeSentence(line)) return false;
  return words.every((word) => {
    const token = word.replace(/[.,]/g, "");
    const first = token[0];
    return Boolean(first && (first === first.toUpperCase() || token === "&" || /^[A-Z]{2,5}$/.test(token)));
  });
}

function namesMatch(line: string, senderName: string): boolean {
  const folded = line.toLowerCase().replace(/[,.]+$/g, "").trim();
  const name = senderName.trim().toLowerCase();
  if (name.length < 3 || name.includes("@")) return false;
  if (folded === name || (name.includes(" ") && folded.startsWith(name))) return true;
  const first = name.split(/\s+/)[0] ?? "";
  return first.length >= 3 && folded === first;
}

function looksLikeSentence(line: string): boolean {
  if (!line || isLocationList(line)) return false;
  if (line.length > 90) return true;
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length >= 10) return true;
  if (line.includes("?") && words.length >= 4) return true;
  if (line.includes("!") && words.length >= 6) return true;
  return /[.!?]$/.test(line) && words.length >= 3;
}

function isClosing(line: string): boolean {
  const folded = line.toLowerCase().replace(/[,.!\s]+$/g, "");
  return [
    "thanks",
    "thank you",
    "thanks!",
    "thanks again",
    "many thanks",
    "best",
    "best regards",
    "best wishes",
    "all the best",
    "kind regards",
    "warm regards",
    "with regards",
    "regards",
    "cheers",
    "sincerely",
    "yours truly",
    "yours sincerely",
    "warmly",
    "take care",
    "talk soon",
  ].includes(folded);
}

function isDeviceFooter(line: string): boolean {
  const folded = line.toLowerCase();
  return folded.startsWith("sent from my ") || folded.startsWith("get outlook for ") || folded === "sent from gmail";
}

/** Enough of the signature to find it in HTML. A short sign-off such as "Best," is included with the next line. */
function signatureNeedle(signature: string): string {
  const lines = signature.split("\n").map((line) => line.trim()).filter(Boolean);
  let needle = "";
  for (const line of lines) {
    needle = needle ? `${needle} ${line}` : line;
    const compact = [...needle].filter((ch) => !/\s/.test(ch) && ch !== "\u00a0");
    if (compact.length >= 6) return needle;
  }
  return lines[0] ?? signature;
}

function firstDistinctLine(text: string): string | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length >= MIN_VISIBLE) return trimmed;
  }
  const compact = text.trim();
  return compact.length >= MIN_VISIBLE ? compact.slice(0, 80) : null;
}

function indexOfPlainText(needle: string, html: string): number {
  const want = [...needle.toLowerCase()].filter((ch) => !/\s/.test(ch) && ch !== "\u00a0");
  if (want.length < 6) return -1;
  let n = 0;
  let matchStart = -1;
  let inTag = false;
  let i = 0;
  while (i < html.length) {
    if (!inTag && html[i] === "<") {
      inTag = true;
      i += 1;
      continue;
    }
    if (inTag) {
      if (html[i] === ">") inTag = false;
      i += 1;
      continue;
    }
    const charStart = i;
    const decoded = nextDecodedCharacter(html, i);
    i = decoded.next;
    const character = decoded.character;
    if (!character || /\s/.test(character) || character === "\u00a0") continue;
    const lower = character.toLowerCase();
    if (lower === want[n]) {
      if (n === 0) matchStart = charStart;
      n += 1;
      if (n === want.length) return matchStart;
    } else if (lower === want[0]) {
      matchStart = charStart;
      n = 1;
    } else {
      matchStart = -1;
      n = 0;
    }
  }
  return -1;
}

function nextDecodedCharacter(html: string, index: number): { character: string | null; next: number } {
  if (html[index] === "&") {
    const semi = html.indexOf(";", index + 1);
    if (semi > index && semi - index <= 10) {
      const name = html.slice(index + 1, semi);
      const mapped = decodedEntity(name);
      if (mapped) return { character: mapped, next: semi + 1 };
    }
  }
  return { character: html[index] ?? null, next: index + 1 };
}

function decodedEntity(value: string): string | null {
  const named: Record<string, string> = {
    nbsp: "\u00a0",
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
  };
  const lower = value.toLowerCase();
  if (named[lower]) return named[lower] ?? null;
  if (lower.startsWith("#x")) {
    const scalar = Number.parseInt(value.slice(2), 16);
    return Number.isFinite(scalar) ? String.fromCodePoint(scalar) : null;
  }
  if (lower.startsWith("#")) {
    const scalar = Number.parseInt(value.slice(1), 10);
    return Number.isFinite(scalar) ? String.fromCodePoint(scalar) : null;
  }
  return null;
}

function lastIndexOfCompact(needle: string, text: string, html: boolean): number {
  const want = [...needle];
  if (want.length < 6) return -1;
  let lastMatch = -1;
  let n = 0;
  let matchStart = -1;
  let inTag = false;
  let i = 0;
  while (i < text.length) {
    if (html) {
      if (!inTag && text[i] === "<") {
        inTag = true;
        i += 1;
        continue;
      }
      if (inTag) {
        if (text[i] === ">") inTag = false;
        i += 1;
        continue;
      }
    }
    const charStart = i;
    let decoded: string;
    if (html && text[i] === "&") {
      const entity = nextDecodedCharacter(text, i);
      i = entity.next;
      if (!entity.character) continue;
      decoded = entity.character;
    } else {
      decoded = text[i] ?? "";
      i += 1;
    }
    const lower = decoded.toLowerCase();
    if (!/[a-z0-9]/i.test(lower)) continue;
    if (lower === want[n]) {
      if (n === 0) matchStart = charStart;
      n += 1;
      if (n === want.length) {
        lastMatch = matchStart;
        n = 0;
        matchStart = -1;
      }
    } else if (lower === want[0]) {
      matchStart = charStart;
      n = 1;
    } else {
      n = 0;
      matchStart = -1;
    }
  }
  return lastMatch;
}

function compactForMatch(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function joinSignatures(parts: string[]): string {
  return parts
    .map((part) => tidy(part))
    .filter(Boolean)
    .join("\n");
}

function tagStartBefore(html: string, index: number): number {
  const from = Math.max(0, index - 240);
  const slice = html.slice(from, index);
  const open = slice.lastIndexOf("<");
  return open >= 0 ? from + open : index;
}

function visibleTextLength(html: string): number {
  return htmlToText(html).replace(/\s+/g, " ").trim().length;
}

function normalize(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function tidy(value: string): string {
  return value
    .replace(/[\u00a0\t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
