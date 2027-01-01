/** Split Gmail/Outlook quoted history, signatures, and legal banners from bubble HTML. */

import {
  isFinishedThankYou,
  openTagHasParagraphMargin,
  peelHtmlSignature,
  peelPlainSignature,
  promoteAltText,
  signatureScore,
  splitAfterLeadingQuotedBlock,
} from "../electron/signatureParse.ts";
import { BoundedCache } from "./boundedCache.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";

export { peelHtmlSignature, peelPlainSignature };

export type PeelHints = {
  senderName?: string;
  senderEmail?: string;
  knownSignature?: string;
  /** The saved signature is exact. Do not pull a sign-off or a title back in. */
  exactSignature?: boolean;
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

/** Gmail snippets often drop "wrote:" and keep the attribution at the end. */
const INLINE_WROTE_SNIPPET = new RegExp(
  `\\bOn\\s+(?:${WEEKDAY}),?\\s+\\S[^\\n]{0,80}?\\d{4}[^\\n]{0,40}?\\d{1,2}:\\d{2}\\s*(?:AM|PM)\\s+[A-Z][^\\n]{0,60}$`,
  "i",
);

const peelCache = new BoundedCache<string, { source: string; value: PeeledEmail }>(400, {
  maxWeight: 12_000_000,
  weight: (entry) =>
    entry.source.length +
    entry.value.visibleHtml.length +
    entry.value.quotedHtml.length +
    entry.value.visibleText.length +
    entry.value.quotedText.length,
});

/** Peeling parses and scans the whole body, so a result is remembered per source and hints. Treat it as read-only. */
export function peelEmail(source: string, hints: PeelHints = {}): PeeledEmail {
  const key = `${hints.senderName ?? ""}\u0001${hints.senderEmail ?? ""}\u0001${hints.knownSignature ?? ""}\u0001${hints.exactSignature ? 1 : 0}\u0001${hints.peelSignature === false ? 0 : 1}\u0001${source.length}\u0001${source.slice(0, 64)}`;
  const hit = peelCache.get(key);
  if (hit && hit.source === source) return hit.value;
  const value = peelEmailUncached(source, hints);
  peelCache.set(key, { source, value });
  return value;
}

/** A lone thank-you or first name with its own margin is a paragraph, not a signature. */
function marginedLoneLine(html: string, signature: string, hints: PeelHints): boolean {
  const text = signature.trim();
  if (!text) return false;
  if (signatureScore(text, hints.senderName ?? "", hints.senderEmail ?? "", false).pass) return false;
  if (!signatureScore(text, hints.senderName ?? "", hints.senderEmail ?? "").pass) return false;
  if (isFinishedThankYou(text)) return true;
  const line = text.split("\n").map((item) => item.trim()).filter(Boolean).at(-1) ?? "";
  const start = html.lastIndexOf(line);
  if (start < 0) return false;
  const tag = tagStartBefore(html, start);
  const openEnd = html.indexOf(">", tag);
  const open = openEnd >= tag ? html.slice(tag, openEnd + 1) : "";
  return openTagHasParagraphMargin(open);
}

function isLoneSenderName(signature: string, senderName: string | undefined): boolean {
  const lines = signature.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) return false;
  const first = senderName?.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return first.length >= 3 && lines[0]!.toLowerCase() === first;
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
      const marked = peelHtmlSignature(visibleHtml, hints);
      visibleHtml = marked.visible;
      htmlSignature = marked.signature;
    }

    let visibleText = tidy(stripLegalAndBanners(htmlToText(visibleHtml)));
    let signature = "";
    let keptPlain = false;
    if (peelSig) {
      const taught = hints.knownSignature?.trim() ?? "";
      const peeled = peelPlainSignature(visibleText, {
        senderName: hints.senderName,
        senderEmail: hints.senderEmail,
        knownSignature: taught,
        exactSignature: hints.exactSignature,
      });
      const loneName = htmlSignature && isLoneSenderName(peeled.signature, hints.senderName);
      const keptParagraph = marginedLoneLine(visibleHtml, peeled.signature, hints);
      if (peeled.signature && !loneName && !keptParagraph) {
        if (!peeled.body.trim()) {
          visibleHtml = "";
          visibleText = "";
        } else {
          const cut = cutHtmlSignature(visibleHtml, peeled.signature, peeled.body);
          if (cut !== null) visibleHtml = cut;
          else keptPlain = true;
          visibleText = tidy(peeled.body);
        }
        signature = peeled.signature;
      }
    }

    visibleText = tidy(stripLegalAndBanners(keptPlain ? visibleText : htmlToText(visibleHtml) || visibleText));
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
  consider(zendeskQuoteCut(html));

  if (earliest < 0) return { visible: html, quoted: "" };
  const start = expandQuoteStart(html, tagStartBefore(html, earliest));
  const visible = html.slice(0, start);
  const quoted = html.slice(start);
  if (visibleTextLength(visible) === 0) return { visible: html, quoted: "" };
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
    if (trimmed && index + 1 < lines.length) {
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
  if (!visibleText) {
    const cutLine = (lines[cut] ?? "").trim();
    if (isOriginalMessageLine(cutLine) || isSeparatorLine(cutLine)) {
      return { visible: visibleText, quoted };
    }
    return splitAfterLeadingQuotedBlock(lines, cut) ?? { visible: source, quoted: "" };
  }
  return { visible, quoted };
}

/** Drop cautions, legal footers, and signatures. Leave quoted replies in place. */
export function peelDisplayChrome(html: string, hints: PeelHints = {}): string {
  let visible = stripLeadingCautionHtml(html);
  visible = stripTrailingLegalHtml(visible);
  if (hints.peelSignature === false) return visible;
  visible = peelHtmlSignature(visible, hints).visible;
  const peeled = peelPlainSignature(stripLegalAndBanners(htmlToText(visible)), hints);
  if (peeled.signature) {
    if (!peeled.body.trim()) return "";
    const cut = cutHtmlSignature(visible, peeled.signature, peeled.body);
    if (cut !== null) visible = cut;
  }
  return stripTrailingLegalHtml(visible);
}


export function stripLegalAndBanners(text: string): string {
  let value = normalize(text);
  const lead = leadingCautionLength(value);
  if (lead > 0) value = value.slice(lead);
  const legal = trailingLegalStart(value);
  if (legal > 0) value = value.slice(0, legal);
  return stripHtmlCommentJunk(value).trim();
}

export function htmlToText(html: string): string {
  let value = promoteAltText(html);
  value = value.length > 200_000 ? value.slice(0, 200_000) : value;
  value = value.replace(/<script[\s\S]*?<\/script>/gi, "");
  value = value.replace(/<style[\s\S]*?<\/style>/gi, "");
  value = value.replace(/<!--[\s\S]*?-->/g, " ");
  // Angle-bracket emails (`<ada@example.com>`) are not tags.
  const hasMarkup = /<\/?[a-z][a-z0-9]*(?:\s|\/|>)/i.test(value);
  const holes: string[] = [];
  value = value.replace(/<(pre|textarea)\b[\s\S]*?<\/\1>/gi, (block) => {
    holes.push(block);
    return `\u0000PRE${holes.length - 1}\u0000`;
  });
  // Word/Outlook wrap inside inline tags. Those source newlines are spaces, not paragraphs.
  // Plain text (forwards, pasted bodies) must keep its own line breaks.
  if (hasMarkup) value = value.replace(/[\r\n]+/g, " ");
  value = value.replace(/\u0000PRE(\d+)\u0000/g, (_, index) => holes[Number(index)] ?? "");
  value = value.replace(/<br\s*\/?>/gi, "\n");
  value = value.replace(/<\/p>/gi, "\n");
  value = value.replace(/<\/div>/gi, "\n");
  value = value.replace(/<\/h[1-6]>/gi, "\n");
  value = value.replace(/<\/t[dh]>/gi, "\n");
  value = value.replace(/<\/tr>/gi, "\n");
  value = value.replace(/<\/li>/gi, "\n");
  value = value.replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(value)
    .replace(/\u00a0/g, " ")
    .replace(/[^\S\n]+/g, " ");
}

export function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

function zendeskQuoteCut(html: string): number {
  const re = /<table\b[^>]*\bclass\s*=\s*["'][^"']*zd-liquid-comment/gi;
  const first = re.exec(html);
  if (!first) return -1;
  const second = re.exec(html);
  return second ? second.index : -1;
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
  consider(text.search(/(?:^|\n)\s*This email is a service from .+Delivered by Zendesk/i));
  consider(text.search(/(?:^|\n)\s*\[[A-Z0-9-]{6,}\]\s*$/i));
  return cut;
}

function stripHtmlCommentJunk(text: string): string {
  return text
    .replace(/^(?:\s*-->\s*\n*)+/, "")
    .replace(/[ \t]*-->[ \t]*$/gm, "")
    .replace(/^\s*-->\s*$/gm, "");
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
  const match = INLINE_WROTE.exec(text) ?? INLINE_WROTE_SNIPPET.exec(text);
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


function signatureNeedle(signature: string): string {
  const lines = signature.split("\n").map((line) => line.trim()).filter(Boolean);
  let needle = "";
  for (const line of lines) {
    needle = needle ? `${needle} ${line}` : line;
    const compact = [...needle].filter((ch) => !/\s/.test(ch) && ch !== "\u00a0");
    // A short company line can repeat under the legal footer. Keep enough of the card.
    if (compact.length >= 24) return needle;
  }
  return needle || lines[0] || signature;
}

function firstDistinctLine(text: string): string | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length >= MIN_VISIBLE) return trimmed;
  }
  const compact = text.trim();
  return compact.length >= MIN_VISIBLE ? compact.slice(0, 80) : null;
}

function indexOfPlainText(needle: string, html: string, options: { from?: number; last?: boolean } = {}): number {
  const want = [...needle.toLowerCase()].filter((ch) => !/\s/.test(ch) && ch !== "\u00a0");
  if (want.length < 4) return -1;
  let n = 0;
  let matchStart = -1;
  let found = -1;
  let inTag = false;
  let i = Math.max(0, options.from ?? 0);
  const feed = (character: string, charStart: number): boolean => {
    if (!character || /\s/.test(character) || character === "\u00a0") return false;
    const lower = character.toLowerCase();
    if (lower === want[n]) {
      if (n === 0) matchStart = charStart;
      n += 1;
      return n === want.length;
    }
    if (lower === want[0]) {
      matchStart = charStart;
      n = 1;
      return n === want.length;
    }
    matchStart = -1;
    n = 0;
    return false;
  };
  const hit = (at: number): number | null => {
    if (!options.last) return at;
    found = at;
    n = 0;
    matchStart = -1;
    return null;
  };
  while (i < html.length) {
    if (!inTag && html[i] === "<") {
      const skipped = skipNonVisibleMarkup(html, i);
      if (skipped > i) {
        i = skipped;
        continue;
      }
      const image = imageAltAt(html, i);
      if (image) {
        for (const character of image.alt) {
          if (feed(character, i)) {
            const done = hit(matchStart);
            if (done !== null) return done;
          }
        }
        i = image.next;
        continue;
      }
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
    if (decoded.character && feed(decoded.character, charStart)) {
      const done = hit(matchStart);
      if (done !== null) return done;
    }
  }
  return found;
}

/** Style, script, and comments are not letter text. A signature search must skip them. */
function skipNonVisibleMarkup(html: string, index: number): number {
  if (html.startsWith("<!--", index)) {
    const end = html.indexOf("-->", index + 4);
    return end < 0 ? html.length : end + 3;
  }
  const open = html.slice(index, index + 8).toLowerCase();
  const close = open.startsWith("<style") ? "</style>" : open.startsWith("<script") ? "</script>" : "";
  if (!close) return index;
  const end = html.toLowerCase().indexOf(close, index);
  return end < 0 ? html.length : end + close.length;
}

/** Cut the last signature block. Keep a postscript that sits under that block. */
function cutHtmlSignature(html: string, signature: string, body: string): string | null {
  const found = signatureCutIndex(html, signature);
  if (found <= 0) return null;
  const tag = tagStartBefore(html, found);
  const start = tag < found && html.slice(tag, found).includes("<") && !html.slice(tag, found).includes(">") ? tag : found;
  if (start <= 0) return null;
  if (htmlToText(html.slice(0, start)).trim().length < MIN_VISIBLE) return null;
  const signatureCompact = compactPlain(signature);
  const bodyLines = body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= MIN_VISIBLE);
  for (let index = bodyLines.length - 1; index >= 0; index--) {
    const line = bodyLines[index]!;
    // A signature line that stayed in the body is not a postscript.
    if (signatureCompact.includes(compactPlain(line))) continue;
    const at = indexOfPlainText(line, html, { from: start + 1 });
    if (at > start) {
      const tail = tagStartBefore(html, at);
      // A hit inside the signature tag is not a postscript.
      if (tail <= start) continue;
      return html.slice(0, start) + html.slice(tail);
    }
  }
  return html.slice(0, start);
}

function signatureCutIndex(html: string, signature: string): number {
  const primary = indexOfPlainText(signatureNeedle(signature), html, { last: true });
  if (primary > 0) return primary;
  for (const line of signature.split("\n").map((item) => item.trim()).filter(Boolean)) {
    const at = indexOfPlainText(line, html, { last: true });
    if (at > 0) return at;
  }
  return -1;
}

function compactPlain(value: string): string {
  return [...value.toLowerCase()].filter((ch) => !/\s/.test(ch) && ch !== "\u00a0").join("");
}

/** A logo name is text for the signature search, even though it sits in an attribute. */
function imageAltAt(html: string, index: number): { alt: string; next: number } | null {
  if (html[index] !== "<") return null;
  const end = html.indexOf(">", index);
  if (end < 0) return null;
  const tag = html.slice(index, end + 1);
  if (!/^<img\b/i.test(tag)) return null;
  const match = /alt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
  const alt = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
  const usable = alt.length >= 2 && !/^image\d|^logo$|^icon$|^signature$/i.test(alt);
  return { alt: usable ? alt : "", next: end + 1 };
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
    copy: "\u00a9",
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
