/**
 * One signature parser for sync and for the bubble.
 * A class or id is enough on its own. A guessed block must score high enough.
 * A signature the user marked, or the last saved block, wins over the guess.
 */

export type PeelHints = {
  senderName?: string;
  senderEmail?: string;
  knownSignature?: string;
  /** The saved signature is exact. Do not pull a sign-off or a title back in. */
  exactSignature?: boolean;
};

export type PersonProfile = {
  inferredName: string;
  title: string;
  company: string;
  phone: string;
  website: string;
  address: string;
  /** Every phone in the block. `phone` is the one to show first (mobile, then direct, then office). */
  phones: string[];
};

const MIN_VISIBLE = 8;
const SCORE_MIN = 4;
const KIND_MIN = 2;

const TITLE_WORDS = new Set([
  "ceo", "cto", "cfo", "coo", "cmo", "cio", "founder", "cofounder", "president", "director",
  "manager", "engineer", "designer", "partner", "principal", "counsel", "attorney", "analyst",
  "specialist", "coordinator", "consultant", "architect", "lead", "officer", "estimator",
  "svp", "evp", "avp", "vp",
]);

const TITLE_FILLERS = new Set([
  "of", "the", "and", "at", "for", "to", "a", "an", "senior", "junior", "associate", "assistant",
  "regional", "global", "vice", "executive", "chief", "financial", "general", "managing",
  "deputy", "interim", "group", "operations", "business", "client", "development", "audit",
]);

const CLOSINGS = [
  "thanks", "thank you", "thanks again", "thanks so much", "many thanks", "best", "best regards",
  "kind regards", "warm regards", "regards", "cheers", "sincerely", "sincerely yours", "warmly",
  "take care", "talk soon", "all the best", "thanks regards", "thank u", "thx", "ty",
  "respectfully", "yours", "yours truly", "cordially", "best wishes", "with regards",
  "looking forward", "kindly",
];

const SKIP_HOSTS = [
  "linkedin.com", "lnkd.in", "twitter.com", "x.com", "facebook.com", "instagram.com", "tiktok.com",
  "youtube.com", "youtu.be", "calendly.com", "google.com", "goo.gl", "gmail.com", "googlemail.com",
  "outlook.com", "hotmail.com", "yahoo.com", "icloud.com",
];

/** HubSpot contact-card icons use camelCase alts that are not readable labels. */
const ICON_ALTS = /^(?:mobilePhone|emailAddress|website|linkedin|facebook|twitter|instagram|youTube|youtube)$/i;

/** Turn an image alt into text so a logo name can count as a signature line. */
export function promoteAltText(html: string): string {
  return html.replace(/<img\b([^>]*)>/gi, (_tag, attrs: string) => {
    const alt = /alt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const text = (alt?.[1] ?? alt?.[2] ?? alt?.[3] ?? "").trim();
    if (
      text.length < 2 ||
      /^image\d|^logo$|^icon$|^signature$/i.test(text) ||
      ICON_ALTS.test(text) ||
      isGeneratedImageAlt(text)
    ) {
      return " ";
    }
    return ` ${text} `;
  });
}

/** `margin:0` is a CSS reset (HubSpot), not a paragraph. A real indent keeps a lone closing in the letter. */
export function openTagHasParagraphMargin(open: string): boolean {
  const re = /margin(?:-(?:top|bottom))?\s*:\s*([^;}]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(open))) {
    if (!cssMarginIsZero(match[1] ?? "")) return true;
  }
  return false;
}

function cssMarginIsZero(value: string): boolean {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return parts.length > 0 && parts.every((part) => /^0+(?:\.0+)?(?:px|pt|em|rem|in|%)?$/i.test(part));
}

/**
 * Some plaintext parts put the quoted original first (`On … wrote:` plus `>` lines),
 * then the reply. Skip that block instead of treating an empty cut as "no quote".
 */
export function splitAfterLeadingQuotedBlock(lines: string[], cut: number): { visible: string; quoted: string } | null {
  if (cut < 0 || cut >= lines.length) return null;
  const header = (lines[cut] ?? "").trim();
  const isWrote = /^On .{8,240}wrote:\s*$/i.test(header);
  if (!isWrote && !header.startsWith(">")) return null;
  let index = cut + (isWrote ? 1 : 0);
  let sawQuoted = header.startsWith(">");
  while (index < lines.length) {
    const trimmed = (lines[index] ?? "").trim();
    if (!trimmed || trimmed.startsWith(">")) {
      if (trimmed.startsWith(">")) sawQuoted = true;
      index += 1;
      continue;
    }
    break;
  }
  if (!sawQuoted) return null;
  const visible = lines.slice(index).join("\n").trim();
  const quoted = lines.slice(0, index).join("\n").trim();
  if (visible.length < MIN_VISIBLE) return null;
  const replyLines = visible.split("\n").map((line) => line.trim()).filter(Boolean);
  if (replyLines.length && replyLines.every((line) => line.startsWith(">"))) return null;
  return { visible, quoted };
}

export function peelHtmlSignature(
  html: string,
  hints: PeelHints = {},
): { visible: string; signature: string } {
  const known = hints.knownSignature?.trim() ?? "";
  if (hints.exactSignature) {
    return { visible: known ? omitExactLines(html, known) : html, signature: known };
  }
  const marked = markerCut(html);
  if (marked) return marked;
  const table = tableCut(html, hints);
  if (table) return table;
  return { visible: html, signature: "" };
}

export function peelPlainSignature(
  text: string,
  hints: PeelHints = {},
): { body: string; signature: string } {
  const taught = hints.knownSignature?.trim() ?? "";
  if (hints.exactSignature) {
    if (taught.length < 4) return { body: text.trim(), signature: "" };
    return peelTaughtSignature(text, taught, hints) ?? { body: text.trim(), signature: "" };
  }
  if (taught.length >= 12) {
    const untaught = peelPlainSignature(text, { ...hints, knownSignature: "" });
    const taughtOnRest = peelTaughtSignature(untaught.body, taught, hints);
    if (taughtOnRest) {
      return {
        body: taughtOnRest.body,
        signature: [untaught.signature, taughtOnRest.signature].filter(Boolean).join("\n\n"),
      };
    }
    if (!untaught.signature) return peelTaughtSignature(text, taught, hints) ?? untaught;
    return untaught;
  }

  const senderName = hints.senderName ?? "";
  const senderEmail = hints.senderEmail ?? "";
  const lines = expandInlineSignatures(reflowSignatureLines(normalize(text).split("\n")), senderName, senderEmail);
  const posted = splitPostscript(lines);
  const dash = peelDashSignature(posted.head, senderName, senderEmail);
  if (dash && signatureScore(dash.signature, senderName, senderEmail).pass) {
    return { body: joinBody(dash.body, posted.trailer), signature: dash.signature };
  }

  const boilerplate = trailingBoilerplate(posted.head, senderName, senderEmail);
  let start = posted.head.length;
  let seenAnchor = false;
  let decorations = 0;
  const kept: string[] = [];
  for (let index = posted.head.length - 1; index >= 0; index--) {
    const trimmed = (posted.head[index] ?? "").trim();
    if (!trimmed) continue;
    let role = boilerplate.has(index) ? "anchor" : lineRole(trimmed, senderName, senderEmail);
    if (role !== "anchor" && role !== "closing" && isSignOffGivenName(trimmed, senderName, contentAbove(posted.head, index))) {
      role = "anchor";
    }
    if (role === "anchor") {
      seenAnchor = true;
      start = index;
      decorations = 0;
      kept.unshift(trimmed);
      continue;
    }
    // A logo alt often sits on the last line, under the real anchors.
    if (!seenAnchor) {
      if (role === "closing") {
        seenAnchor = true;
        start = index;
        decorations = 0;
        kept.unshift(trimmed);
        continue;
      }
      if (role === "decoration" && decorations < 2) {
        decorations += 1;
        continue;
      }
      break;
    }
    if (role === "body") break;
    if (role === "closing") {
      start = index;
      decorations = 0;
      kept.unshift(trimmed);
      continue;
    }
    if (role === "decoration" && decorations < 4) {
      if (!seenSignOff(kept, senderName) && isActionLine(trimmed)) break;
      if (
        seenSignOff(kept, senderName) &&
        (isLooseWord(trimmed, senderName, kept) ||
          isActionLine(trimmed) ||
          isContentLabel(trimmed) ||
          trimmed.split(/\s+/).length >= 6 ||
          /^[·•]\s*\S+$/.test(trimmed))
      ) {
        break;
      }
      start = index;
      decorations += 1;
      kept.unshift(trimmed);
      continue;
    }
    break;
  }

  if (!seenAnchor || start >= posted.head.length) return { body: text.trim(), signature: "" };
  const body = joinBody(posted.head.slice(0, start).join("\n").trim(), posted.trailer);
  const signature = posted.head.slice(start).join("\n").trim();
  if (!signature) return { body: text.trim(), signature: "" };
  const scored = signatureScore(signature, senderName, senderEmail);
  if (
    body.trim().length < MIN_VISIBLE &&
    !scored.pass &&
    signature.split("\n").some((line) => {
      const trimmed = line.trim();
      return (
        looksLikeSentence(trimmed) &&
        !isInlineCard(trimmed, senderName) &&
        !isSignatureFooter(trimmed) &&
        !isBoilerplate(trimmed) &&
        !isImageJunk(trimmed)
      );
    })
  ) {
    return { body: text.trim(), signature: "" };
  }
  if (!scored.pass) return { body: text.trim(), signature: "" };
  return { body, signature };
}

export type SignatureScore = { score: number; kinds: number; pass: boolean; closing: boolean };

/** A guessed block needs two kinds of contact fact, or a closing plus a name. */
export function signatureScore(signature: string, senderName = "", senderEmail = "", loneLine = true): SignatureScore {
  const lines = signature.split("\n").map((line) => line.trim()).filter(Boolean);
  let score = 0;
  const kinds = new Set<string>();
  let closing = false;
  let ownName = false;
  for (const line of lines) {
    const part = scoreLine(line, senderName, senderEmail);
    score += part.points;
    for (const kind of part.kinds) kinds.add(kind);
    if (part.closing) closing = true;
    const named = nameStrength(line, senderName);
    // A street line can start with the sender's name. A name line has no digits.
    if ((named === "full" || named === "first") && !/\d/.test(line)) ownName = true;
    else if (startsWithSender(line, senderName) && !/\d/.test(line) && !/\b(llc|inc|ltd|corp)\b/i.test(line)) ownName = true;
    if (isInlineCard(line, senderName)) ownName = true;
  }
  const personal = ownName || kinds.has("phone") || kinds.has("email") || kinds.has("team") || closing;
  // "Thanks!" is a finished line in the letter. "Thanks," still introduces a name.
  const loneClosing = loneLine && closing && lines.length === 1 && !isFinishedThankYou(signature);
  const pass =
    personal &&
    ((score >= SCORE_MIN && kinds.size >= KIND_MIN) ||
      (closing && (kinds.has("name") || kinds.has("team")) && score >= 2) ||
      (closing && (kinds.has("email") || kinds.has("phone")) && score >= 3) ||
      (kinds.has("name") && (kinds.has("team") || kinds.has("company")) && score >= 2) ||
      (ownName && closing && lines.length <= 4 && score >= 1) ||
      (ownName && !closing && kinds.size >= 2 && lines.length <= 4 && score >= 2) ||
      (loneLine && ownName && lines.length === 1) ||
      loneClosing);
  return { score, kinds: kinds.size, pass, closing };
}

export function isFinishedThankYou(text: string): boolean {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) return false;
  return /^(?:thanks|thank you|thanks again|thanks so much|many thanks)[!./]?\s*$/i.test(lines[0]!);
}

export function parseProfile(signature: string, senderName: string, senderEmail: string): PersonProfile {
  const lines = signature
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => line && !isClosing(line) && !isDeviceFooter(line));
  const profile: PersonProfile = {
    inferredName: "",
    title: "",
    company: "",
    phone: "",
    website: "",
    address: "",
    phones: [],
  };
  const addressParts: string[] = [];
  const foundPhones: { value: string; rank: number; index: number }[] = [];
  for (const line of lines) {
    for (const phone of phonesFromLine(line)) {
      if (foundPhones.some((item) => item.value.replace(/\D/g, "") === phone.value.replace(/\D/g, ""))) continue;
      foundPhones.push({ ...phone, index: foundPhones.length });
    }
    const site = profile.website ? "" : websiteFromLine(line, senderEmail);
    if (site) profile.website = site;
    if (site && (isWebsite(line) || line.replace(/https?:\/\/\S+|www\.\S+/gi, "").trim().length < 3)) continue;
    if (isEmailLine(line, senderEmail)) continue;
    if (isAddress(line)) {
      addressParts.push(line);
      continue;
    }
    if (
      !profile.inferredName &&
      !isSignaturePlaceholderName(line) &&
      (profileNamesMatch(line, senderName) || looksLikePersonName(line))
    ) {
      profile.inferredName = line.replace(/[,.]+$/g, "").trim();
      continue;
    }
    if (!profile.title && isTitle(line)) {
      profile.title = line;
      continue;
    }
    if (!profile.company && looksLikeCompany(line)) profile.company = line;
  }
  foundPhones.sort((a, b) => a.rank - b.rank || a.index - b.index);
  profile.phones = foundPhones.map((item) => item.value);
  profile.phone = profile.phones[0] ?? "";
  if (addressParts.length) profile.address = dedupeAddressParts(addressParts).join(", ");
  if (!profile.inferredName && looksLikePersonName(senderName) && !isSignaturePlaceholderName(senderName)) {
    profile.inferredName = senderName;
  }
  return profile;
}

export type SignatureContactFields = {
  title?: string;
  company?: string;
  phone?: string;
  website?: string;
  address?: string;
  signatureText?: string;
  signaturePhones?: string[];
  signatureLocked?: boolean;
};

/** Fill contact fields from a signature. A locked signature keeps the fields the user marked. */
export function contactFieldsFromSignature(
  profile: PersonProfile,
  signature: string,
  existing: SignatureContactFields,
): SignatureContactFields {
  if (existing.signatureLocked) {
    return {
      title: existing.title,
      company: existing.company,
      phone: existing.phone,
      website: existing.website,
      address: existing.address,
      signatureText: existing.signatureText,
      signaturePhones: existing.signaturePhones,
      signatureLocked: true,
    };
  }
  const extra = profile.phones.filter((phone) => phone && phone !== profile.phone);
  const signaturePhones = existing.signaturePhones?.length ? existing.signaturePhones : extra.length ? extra : undefined;
  return {
    title: existing.title || profile.title || undefined,
    company: existing.company || profile.company || undefined,
    phone: existing.phone || profile.phone || undefined,
    website: existing.website || profile.website || undefined,
    address: existing.address || profile.address || undefined,
    signatureText: existing.signatureText || signature || undefined,
    signaturePhones,
  };
}

export function dedupeAddressParts(parts: string[]): string[] {
  const fold = (value: string) => value.toLowerCase().replace(/[\s,]+/g, " ").trim();
  const kept: string[] = [];
  for (const part of parts) {
    const folded = fold(part);
    if (!folded) continue;
    if (kept.some((other) => ` ${fold(other)} `.includes(` ${folded} `))) continue;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (` ${folded} `.includes(` ${fold(kept[i]!)} `)) kept.splice(i, 1);
    }
    kept.push(part.trim());
  }
  return kept;
}

/** Drop the saved signature lines and leave a line the user removed from that signature. */
function omitExactLines(html: string, known: string): string {
  const lines = known.split("\n").map((line) => compactForMatch(line)).filter((line) => line.length >= 4);
  if (!lines.length) return html;
  const leaf = /<(div|p|span|li|td|h[1-6])\b[^>]*>(?:(?!<(?:div|p|span|li|td|h[1-6])\b)[\s\S])*?<\/\1>/gi;
  return html.replace(leaf, (full) => {
    const text = compactForMatch(htmlToPlain(full));
    return text && lines.includes(text) ? "" : full;
  });
}

/** Remove a highlighted slice from a saved signature. */
export function cutSignatureText(source: string, start: number, end: number): string {
  const from = Math.max(0, Math.min(start, end, source.length));
  const to = Math.min(source.length, Math.max(start, end, 0));
  return `${source.slice(0, from)}${source.slice(to)}`.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function markerCut(html: string): { visible: string; signature: string } | null {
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
  const prefixed = /\bid\s*=\s*(?:"[^"]*signature"|'[^']*signature')/gi;
  let match: RegExpExecArray | null;
  while ((match = prefixed.exec(html))) consider(match.index);
  const classAttr = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  while ((match = classAttr.exec(html))) {
    const tokens = (match[1] ?? match[2] ?? "").split(/\s+/);
    if (tokens.some((token) => isSignatureClass(token))) consider(match.index);
  }
  if (earliest < 0) return null;
  earliest = includeLeadingSignOff(html, earliest);
  let visible = html.slice(0, earliest);
  let signature = html.slice(earliest);
  const recovered = recoverWrappedMessage(signature);
  if (recovered) {
    visible += recovered.visible;
    signature = recovered.signature;
  }
  if (plainLength(visible) < MIN_VISIBLE && !/z8l-signature/i.test(signature)) return null;
  return { visible, signature };
}

/**
 * Outlook often wraps the reply plus the card in `#Signature`. Keep the prose;
 * peel from the contact table (or from a closing + name) onward.
 */
function recoverWrappedMessage(signatureHtml: string): { visible: string; signature: string } | null {
  for (const table of balancedTables(signatureHtml)) {
    const text = htmlToPlain(table.block);
    if (tableLooksLikeMessage(text) || tableLooksLikeDialIn(text)) continue;
    const scored = signatureScore(text, "", "");
    if (!/mailto:|tel:/i.test(table.block) && !scored.pass) continue;
    const before = signatureHtml.slice(0, table.start);
    if (plainLength(before) < MIN_VISIBLE) continue;
    if (!looksLikeRecoveredMessage(htmlToPlain(before))) continue;
    return { visible: before, signature: signatureHtml.slice(table.start) };
  }
  return recoverWrappedAtClosing(signatureHtml);
}

function recoverWrappedAtClosing(html: string): { visible: string; signature: string } | null {
  const peeled = peelPlainSignature(htmlToPlain(html));
  if (!peeled.signature || peeled.body.trim().length < MIN_VISIBLE) return null;
  if (!looksLikeRecoveredMessage(peeled.body)) return null;
  const needle = peeled.signature.split("\n").map((line) => line.trim()).find((line) => line.length >= 3);
  if (!needle) return null;
  const idx = lastIndexOfCompact(compactForMatch(needle), html);
  if (idx < 0) return null;
  const start = tagStartBefore(html, idx);
  if (plainLength(html.slice(0, start)) < MIN_VISIBLE) return null;
  return { visible: html.slice(0, start), signature: html.slice(start) };
}

function looksLikeRecoveredMessage(text: string): boolean {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return false;
  if (lines.every((line) => isClosing(line) || /^--\s*$/.test(line))) return false;
  const joined = lines.join(" ");
  if (isBoilerplate(joined) || isLegalContinuation(joined)) return false;
  const words = joined.split(/\s+/).filter(Boolean);
  if (words.length < 10) return false;
  const conversational =
    /\b(?:you|your|we|please|confirm|thanks for|thank you for|following up|as discussed|let me know)\b/i.test(
      joined,
    );
  const sentences = lines.filter((line) => looksLikeProse(line) || looksLikeSentence(line));
  return conversational || sentences.length >= 2 || words.length >= 18;
}

/** "Best," sits in its own line above the signature div. Take that sign-off with the block. */
function includeLeadingSignOff(html: string, marker: number): number {
  const before = html.slice(0, marker);
  const plain = htmlToPlain(before).replace(/\n+$/g, "");
  const lines = plain.split("\n");
  const trailing: string[] = [];
  for (let i = lines.length - 1; i >= 0 && trailing.length < 3; i--) {
    const line = (lines[i] ?? "").trim();
    if (!line) {
      if (!trailing.length) continue;
      break;
    }
    if (isClosing(line) || /^--\s*$/.test(line)) {
      trailing.unshift(line);
      continue;
    }
    break;
  }
  if (!trailing.length) return marker;
  const start = lastIndexOfCompact(compactForMatch(trailing[0] ?? ""), before);
  if (start < 0) return marker;
  const tag = tagStartBefore(before, start);
  const openEnd = before.indexOf(">", tag);
  const open = openEnd >= tag ? before.slice(tag, openEnd + 1) : "";
  // A closing with its own (non-zero) margin is a paragraph of the message, not the sign-off.
  if (openTagHasParagraphMargin(open)) return marker;
  const between = htmlToPlain(before.slice(tag, start)).trim();
  const cut = between ? start : tag;
  const leftover = htmlToPlain(html.slice(0, cut)).replace(/\s+/g, " ").trim();
  if (!leftover) return marker;
  // A short code or "Yes" is still the message. A leftover closing is not.
  if (leftover.length < MIN_VISIBLE && (isClosing(leftover) || /^--\s*$/.test(leftover))) return marker;
  return cut;
}

/**
 * Nested Outlook cards wrap name / title / phones in inner tables. A non-greedy
 * `/<table>.*?<\/table>/` stops at the first close, so the outer card never
 * scores as one block. Walk balanced ranges, outermost first.
 */
function balancedTables(html: string): Array<{ start: number; end: number; block: string }> {
  const events: Array<{ kind: "open" | "close"; index: number; end: number }> = [];
  const openRe = /<table\b[^>]*>/gi;
  const closeRe = /<\/table>/gi;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html))) {
    events.push({ kind: "open", index: match.index, end: match.index + match[0].length });
  }
  while ((match = closeRe.exec(html))) {
    events.push({ kind: "close", index: match.index, end: match.index + match[0].length });
  }
  events.sort((a, b) => a.index - b.index || (a.kind === "close" ? -1 : 1));
  const stack: number[] = [];
  const tables: Array<{ start: number; end: number; block: string }> = [];
  for (const event of events) {
    if (event.kind === "open") {
      stack.push(event.index);
      continue;
    }
    const start = stack.pop();
    if (start == null) continue;
    tables.push({ start, end: event.end, block: html.slice(start, event.end) });
  }
  tables.sort((a, b) => a.start - b.start || b.end - a.end);
  return tables;
}

function tableCut(html: string, hints: PeelHints): { visible: string; signature: string } | null {
  for (const table of balancedTables(html)) {
    const text = htmlToPlain(table.block);
    if (tableLooksLikeMessage(text) || tableLooksLikeDialIn(text)) continue;
    if (!tableLooksLikeContactCard(table.block, text, hints)) continue;
    // A title or a hidden preheader is not the message. A layout table that follows only those stays in the body.
    if (plainLength(messageBeforeTable(html.slice(0, table.start))) < MIN_VISIBLE) continue;
    const rest = html.slice(table.end);
    if (plainLength(rest) >= MIN_VISIBLE && !restIsSignatureTail(rest)) {
      return { visible: `${html.slice(0, table.start)}${rest}`, signature: table.block };
    }
    const cut = includeLeadingSignOff(html, table.start);
    return { visible: html.slice(0, cut), signature: html.slice(cut) };
  }
  return null;
}

/** Outlook cards often use a website href and plain-text phones instead of mailto/tel. */
function tableLooksLikeContactCard(block: string, text: string, hints: PeelHints): boolean {
  if (!signatureScore(text, hints.senderName ?? "", hints.senderEmail ?? "").pass) return false;
  if (/mailto:|tel:/i.test(block)) return true;
  return /https?:\/\/|www\./i.test(block) || isPhone(text);
}

function isSignatureClass(token: string): boolean {
  const folded = token.trim().toLowerCase();
  if (!folded) return false;
  return (
    folded === "signature" ||
    folded === "signature-root" ||
    folded === "hs_signature" ||
    folded.endsWith("-signature") ||
    folded.endsWith("_signature")
  );
}

function tableLooksLikeMessage(text: string): boolean {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !isLegalContinuation(line) && !isBoilerplate(line) && !isSignatureFooter(line));
  if (lines.some((line) => isGreeting(line))) return true;
  const prose = lines.filter((line) => looksLikeProse(line) || (looksLikeSentence(line) && line.split(/\s+/).length >= 8));
  return prose.length >= 2;
}

function tableLooksLikeDialIn(text: string): boolean {
  return /join via audio|webinar id|\bor, dial:/i.test(text);
}

function restIsSignatureTail(html: string): boolean {
  const lines = htmlToPlain(html).split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return true;
  return lines.every(
    (line) =>
      isBoilerplate(line) ||
      isLegalContinuation(line) ||
      isOptOut(line) ||
      isSignatureFooter(line) ||
      isJunkTail(line) ||
      isTicketFooter(line) ||
      isLocationList(line) ||
      isImageJunk(line) ||
      isOfficeLabel(line) ||
      isTitle(line) ||
      isAddress(line) ||
      isSignatureWebsite(line) ||
      isSlogan(line) ||
      isClosing(line) ||
      looksLikePersonName(line) ||
      (isPhone(line) && isCardPhone(line)) ||
      /^--\s*$/.test(line) ||
      !line.replace(/[\s\u200b\u200c\u200d\ufeff\u00ad]+/g, "") ||
      line.length < 3,
  );
}

function peelDashSignature(
  lines: string[],
  senderName: string,
  senderEmail: string,
): { body: string; signature: string } | null {
  let sig = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === "-- " || lines[i] === "--") {
      sig = i;
      break;
    }
  }
  if (sig <= 0) return null;
  const body = lines.slice(0, sig).join("\n").trim();
  const signature = lines.slice(sig + 1).join("\n").trim();
  if (body.length < MIN_VISIBLE || !signature) return null;
  const inLastThird = sig >= (lines.length * 2) / 3;
  if (inLastThird) return { body, signature };
  if (signatureScore(signature, senderName, senderEmail).pass) return { body, signature };
  return null;
}

function peelTaughtSignature(
  text: string,
  known: string,
  hints: PeelHints,
): { body: string; signature: string } | null {
  const senderName = hints.senderName ?? "";
  const senderEmail = hints.senderEmail ?? "";
  const knownLines = known
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => {
      if (compactForMatch(line).length < 4) return false;
      if (isClosing(line) || isAddress(line) || isPhone(line) || isBoilerplate(line)) return true;
      // A saved letter sentence is not a signature anchor.
      if (looksLikeProse(line) || looksLikeSentence(line)) return false;
      return true;
    });
  const lines = normalize(text).split("\n");
  let anchor = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) continue;
    if (knownLines.some((knownLine) => lineMatchesKnown(trimmed, knownLine))) {
      anchor = i;
      break;
    }
  }
  if (anchor < 0) return compactTaughtCut(text, known);

  let start = anchor;
  for (let i = anchor - 1; i >= 0; i--) {
    const trimmed = (lines[i] ?? "").trim();
    // HTML tables put blank lines between every signature row.
    if (!trimmed) continue;
    const knownHit = knownLines.some((knownLine) => lineMatchesKnown(trimmed, knownLine));
    if (hints.exactSignature && !knownHit) break;
    if (lineRole(trimmed, senderName, senderEmail) === "body" && !knownHit) {
      break;
    }
    start = i;
  }

  let end = anchor;
  for (let i = anchor + 1; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) continue;
    const knownHit = knownLines.some((knownLine) => lineMatchesKnown(trimmed, knownLine));
    const role = lineRole(trimmed, senderName, senderEmail);
    if (hints.exactSignature && !knownHit) break;
    if (role === "body" && !knownHit) break;
    end = i;
  }

  const tail = lines.slice(end + 1).join("\n").trim();
  const body = [lines.slice(0, start).join("\n").trim(), tail].filter(Boolean).join("\n\n");
  const signature = lines.slice(start, end + 1).join("\n").trim();
  const marked = compactForMatch(known).includes(compactForMatch(signature));
  if (body.length < MIN_VISIBLE || signature.length < (marked ? 4 : 12)) return null;
  const endsNearClose = end >= (lines.length * 2) / 3;
  if (!endsNearClose && !signatureScore(signature, senderName, senderEmail).pass) return null;
  return { body, signature };
}

function compactTaughtCut(text: string, known: string): { body: string; signature: string } | null {
  const compact = compactForMatch(known);
  if (compact.length < 12) return null;
  const cut = lastIndexOfCompact(compact, text);
  if (cut < 0) return null;
  const body = text.slice(0, cut).trim();
  const signature = text.slice(cut).trim();
  if (body.length < MIN_VISIBLE || signature.length < 12) return null;
  return { body, signature };
}

function lineMatchesKnown(line: string, knownLine: string): boolean {
  const left = compactForMatch(line);
  const right = compactForMatch(knownLine);
  if (left.length < 4 || right.length < 4) return false;
  if (left === right) return true;
  // A message line may add words around a saved line. A short cell such as "Trystan"
  // is not the saved line "Trystan Henry, CPP PECP".
  // A sentence that only mentions a saved department is not that saved line.
  if (looksLikeProse(line) || looksLikeSentence(line)) return false;
  return left.includes(right) && right.length >= 8;
}

function scoreLine(
  line: string,
  senderName: string,
  senderEmail: string,
): { points: number; kinds: string[]; closing: boolean } {
  const kinds: string[] = [];
  let points = 0;
  if (isPhone(line)) {
    points += 3;
    kinds.push("phone");
  }
  if (isEmailLine(line, senderEmail)) {
    const own = senderEmail.trim() && line.toLowerCase().includes(senderEmail.trim().toLowerCase());
    points += own ? 3 : 2;
    kinds.push("email");
  } else if (senderEmail.trim() && isPhone(line) && line.toLowerCase().includes(senderEmail.trim().toLowerCase())) {
    points += 2;
    kinds.push("email");
  }
  if (senderName.trim() && isPhone(line) && line.toLowerCase().includes(senderName.trim().toLowerCase())) {
    points += 2;
    kinds.push("name");
  }
  const name = nameStrength(line, senderName);
  if (name === "full") {
    points += 2;
    kinds.push("name");
  } else if (name === "first" || name === "shaped") {
    points += 1;
    kinds.push("name");
  }
  if (isTitle(line)) {
    points += 2;
    kinds.push("title");
  }
  if (isAddress(line)) {
    points += 2;
    kinds.push("address");
  }
  if (isSignatureWebsite(line)) {
    points += 2;
    kinds.push("website");
  }
  if (isDeviceFooter(line)) {
    points += 2;
    kinds.push("device");
  }
  if (isSlogan(line) || isSignatureFooter(line) || isBoilerplate(line) || isLinkRow(line)) {
    points += 1;
    kinds.push("footer");
  }
  if (isTeamSignoff(line) || isDepartmentSignoff(line)) {
    points += 2;
    kinds.push("team");
  }
  if (isCompanySignoff(line, senderName)) {
    points += 2;
    kinds.push("company");
  }
  if (isGivenName(line)) {
    points += 1;
    kinds.push("name");
  }
  if (isInlineCard(line, senderName)) {
    points += 4;
    kinds.push("name");
    kinds.push("title");
  }
  const closing = kinds.length === 0 && isClosing(line);
  if (closing) points += 1;
  return { points, kinds, closing };
}

function nameStrength(line: string, senderName: string): "full" | "first" | "shaped" | null {
  const folded = line.toLowerCase().replace(/[,.]+$/g, "").trim();
  const name = senderName.trim().toLowerCase();
  if (name.length >= 3 && !name.includes("@")) {
    if (folded === name) return "full";
    if (name.includes(" ") && folded.startsWith(name)) {
      const rest = folded.slice(name.length).trim();
      if (!rest || /^[,|·/&-]/.test(rest)) return "full";
    }
    const first = name.split(/\s+/)[0] ?? "";
    if (first.length >= 3 && !WEAK_FIRST.has(first) && folded === first) return "first";
  }
  if (looksLikePersonName(line)) return "shaped";
  return null;
}

type LineRole = "anchor" | "closing" | "decoration" | "body";

function lineRole(line: string, senderName: string, senderEmail: string): LineRole {
  if (isImageJunk(line)) return "decoration";
  if (
    isDeviceFooter(line) ||
    isSignatureFooter(line) ||
    isBoilerplate(line) ||
    isSlogan(line) ||
    isTeamSignoff(line) ||
    isDepartmentSignoff(line) ||
    isFieldLabel(line) ||
    isBookingLine(line)
  ) {
    return "anchor";
  }
  if (isClosing(line)) return "closing";
  if (/^[a-z]{3,}:\s*\+?\d/i.test(line.trim()) && !/^(?:mobile|cell|office|tel|phone|direct|fax)\b/i.test(line.trim())) return "body";
  if (isSectionHeading(line)) return "body";
  if (isLinkRow(line)) return "anchor";
  if (isCredentialLine(line)) return "anchor";
  if (isAddress(line)) return "anchor";
  if (isInlineCard(line, senderName)) return "anchor";
  if (isTagline(line)) return "decoration";
  if (looksLikeProse(line)) return "body";
  if (isPhone(line) && !isCardPhone(line) && !/@/.test(line) && !/\/\//.test(line)) return "body";
  if ((isPhone(line) && isCardPhone(line)) || isSignatureWebsite(line) || isCompactSignatureLine(line)) return "anchor";
  if (nameStrength(line, senderName) || isTitle(line) || isLocationList(line) || isOfficeLabel(line)) return "anchor";
  if (isEmailLine(line, senderEmail)) return "anchor";
  if (looksLikeSentence(line)) return "body";
  if (line.length <= 80 && !line.includes("?")) return "decoration";
  return "body";
}

function isInlineCard(line: string, senderName: string): boolean {
  const name = senderName.trim();
  if (name.length < 5 || name.includes("@")) return false;
  if (!line.toLowerCase().startsWith(name.toLowerCase())) return false;
  const words = name.split(/\s+/);
  if (words.length < 2 || /\b(inc|llc|ltd|team|media|news|bank|google|oracle)\b/i.test(name)) return false;
  const rest = line.slice(name.length, name.length + 80);
  const titled = /\b(manager|director|president|partner|founder|officer|consultant|engineer|counsel|svp|ceo|cto|cfo)\b/i.test(rest);
  if (titled && (isPhone(line) || /@/.test(line) || line.length <= 240)) return true;
  return isPhone(line) && /@/.test(line);
}

function isCardPhone(line: string): boolean {
  const trimmed = line.replace(/^[\p{Extended_Pictographic}\p{So}\s|/]+/u, "").trim();
  if (/^(?:mobile(?:\s*phone)?|cell|office|tel|phone|direct|fax)\b/i.test(trimmed)) return true;
  if (/^mobilePhone\b/i.test(trimmed)) return true;
  if (/^[A-Za-z]\s*[:.]?\s*[+(]?\d/.test(trimmed)) return true;
  if (/^[+()]?\d/.test(trimmed)) return true;
  return /[·|]\s*[+(]?\d/.test(trimmed);
}

/** A phone or a street inside a sentence is still the sentence. */
function looksLikeProse(line: string): boolean {
  if (!looksLikeSentence(line)) return false;
  const stripped = line
    .replace(PHONE_RE, " ")
    .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ");
  return stripped.split(/\s+/).filter(Boolean).length >= 6;
}

const WEAK_FIRST = new Set(["the", "team", "inc", "mr", "mrs", "ms", "dr", "dear", "hey", "hi"]);

function joinBody(body: string, trailer: string[]): string {
  const extra = trailer.join("\n").trim();
  return [body.trim(), extra].filter(Boolean).join("\n\n");
}

/** A postscript or an opt-out under the card stays in the message. */
function splitPostscript(lines: string[]): { head: string[]; trailer: string[] } {
  const content: number[] = [];
  lines.forEach((line, index) => {
    if (line.trim()) content.push(index);
  });
  if (!content.length) return { head: lines, trailer: [] };
  let cut = content.length;
  let index = content.length - 1;
  while (
    index >= 0 &&
    (isOptOut(lines[content[index]!] ?? "") ||
      isJunkTail(lines[content[index]!] ?? "") ||
      isTicketFooter(lines[content[index]!] ?? "") ||
      isHtmlCommentJunk(lines[content[index]!] ?? ""))
  ) {
    cut = index;
    index -= 1;
  }
  // A postscript can sit above an unsubscribe line. Keep the postscript in the message.
  let scan = index;
  while (
    scan >= 0 &&
    (isUnsubscribeLine(lines[content[scan]!] ?? "") || isHtmlCommentJunk(lines[content[scan]!] ?? ""))
  ) {
    scan -= 1;
  }
  if (scan >= 0 && scan < index && /^p\.?\s*s\.?\b/i.test((lines[content[scan]!] ?? "").trim())) {
    cut = scan;
  }
  if (index >= 0 && index === content.length - 1) {
    const line = (lines[content[index]!] ?? "").trim();
    const previous = index > 0 ? (lines[content[index - 1]!] ?? "").trim() : "";
    if (looksLikeProse(line) && !isBoilerplate(line) && (/^did you know\??$/i.test(previous) || isOptOut(previous))) {
      cut = /^did you know\??$/i.test(previous) ? index - 1 : index;
    }
  }
  if (cut >= content.length) return { head: lines, trailer: [] };
  const start = content[cut] ?? lines.length;
  return { head: lines.slice(0, start), trailer: lines.slice(start) };
}

function isOptOut(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (/^p\.?\s*s\.?\b/.test(folded) || /^ps\b/.test(folded)) return true;
  return /not of interest|no thanks|won['’]?t email|last from me|isn['’]?t relevant|not relevant|not interested|rather not hear|not follow-?up|fewer emails from me|did not make this request|stop sending you emails/.test(
    folded,
  );
}

function isTicketFooter(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (/did this solve your issue|set this ticket to solved|this ticket is solved/.test(folded)) return true;
  if (/in reference to ticket|delivered by zendesk|service from twilio/.test(folded)) return true;
  return /^\[[a-z0-9-]{6,}\]$/i.test(line.trim());
}

function isHtmlCommentJunk(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === "-->" || /^@\d{4}\b/.test(trimmed) || /^[A-Z]{2,}\d{3,}$/.test(trimmed);
}

function isUnsubscribeLine(line: string): boolean {
  return /\bunsubscribe\b|\bemail preferences\b|\bmanage (your )?preferences\b/i.test(line);
}

function isJunkTail(line: string): boolean {
  const trimmed = line.trim();
  return /^&?uid=/i.test(trimmed) || /alt="/.test(trimmed) || /^<img\b/i.test(trimmed);
}

function contentAbove(lines: string[], index: number): string {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function isActionLine(line: string): boolean {
  const trimmed = line.trim();
  const words = trimmed.split(/\s+/);
  if (words.length < 2) return false;
  if (/^(?:read|review)\b/i.test(trimmed) && words.length < 3) return false;
  return /^(?:following up|view|create|explore|click|see|read|open|download|review|track|use|learn|go to)\b/i.test(trimmed);
}

/** A help-link title above a company sign-off. A job title stays in the card. */
function isContentLabel(line: string): boolean {
  const trimmed = line.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 3 || words.length > 10) return false;
  if (isTitle(trimmed) || looksLikePersonName(trimmed) || looksLikeCompany(trimmed)) return false;
  if (isAddress(trimmed) || isPhone(trimmed) || isSlogan(trimmed)) return false;
  if (/^(?:thanks|thank you|best|regards|sincerely|cheers|warmly|yours)\b/i.test(trimmed)) return false;
  return words.slice(1).some((word) => /^[a-z]/.test(word));
}

function isGivenName(line: string): boolean {
  if (!/^[A-Z][a-z'’-]{1,14}$/.test(line.trim())) return false;
  const folded = line.trim().toLowerCase();
  return !new Set(["book", "image", "thanks", "best", "regards", "dear", "team", "the", "and", "for", "from", "click", "view", "email", "phone", "mobile", "office", "website", "linkedin", "yes", "no", "hi", "hey", "hello", "sure"]).has(folded);
}

function isSignOffGivenName(line: string, senderName: string, above: string): boolean {
  if (!isGivenName(line)) return false;
  if (startsWithSender(line, senderName) || nameStrength(line, senderName) === "first") return true;
  return isClosing(above);
}

function startsWithSender(line: string, senderName: string): boolean {
  const first = senderName.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (first.length < 3 || WEAK_FIRST.has(first)) return false;
  const folded = line.trim().toLowerCase();
  const full = senderName.trim().toLowerCase();
  if (full.includes(" ") && folded.startsWith(`${full} `)) return false;
  if (folded === first) return true;
  return folded.startsWith(`${first} `) && folded.split(/\s+/).length <= 4;
}

function seenSignOff(lines: string[], senderName: string): boolean {
  return lines.some((line) => isClosing(line) || isTeamSignoff(line) || nameStrength(line, senderName) !== null);
}

/** "Sure" above a card is the message. "Christina" under "Christina Kim" is the card. */
function isLooseWord(line: string, senderName: string, included: string[]): boolean {
  const words = line.trim().split(/\s+/);
  if (words.length !== 1) return false;
  if (isFieldLabel(line) || isClosing(line) || isImageJunk(line) || isTeamSignoff(line)) return false;
  const token = (words[0] ?? "").replace(/[,.]+$/g, "");
  if (!token) return false;
  const first = senderName.trim().split(/\s+/)[0] ?? "";
  if (first.length >= 3 && !WEAK_FIRST.has(first.toLowerCase()) && token.toLowerCase() === first.toLowerCase()) return false;
  const folded = token.toLowerCase();
  if (included.some((item) => item.toLowerCase().startsWith(`${folded} `) || item.toLowerCase().startsWith(`${folded},`))) return false;
  return true;
}

function trailingBoilerplate(lines: string[], senderName: string, senderEmail: string): Set<number> {
  const marked = new Set<number>();
  const pending: number[] = [];
  let marking = false;
  for (let index = lines.length - 1; index >= 0 && marked.size + pending.length < 16; index--) {
    const trimmed = (lines[index] ?? "").trim();
    if (!trimmed) continue;
    if (isStrongCard(trimmed, senderName, senderEmail)) break;
    if (
      isBoilerplate(trimmed) ||
      isSignatureFooter(trimmed) ||
      isLegalContinuation(trimmed) ||
      isTicketFooter(trimmed) ||
      isHtmlCommentJunk(trimmed) ||
      isOptOut(trimmed) ||
      isCompanyBoast(trimmed)
    ) {
      marking = true;
      for (const item of pending) marked.add(item);
      pending.length = 0;
      marked.add(index);
      continue;
    }
    if (!marking) {
      if (pending.length >= 6) break;
      pending.push(index);
      continue;
    }
    // Keep a street line that sits inside the footer. Do not keep the survey or the message.
    if (isAddress(trimmed) || isImageJunk(trimmed)) {
      marked.add(index);
      continue;
    }
    break;
  }
  return marked;
}

function isStrongCard(line: string, senderName: string, senderEmail: string): boolean {
  if (isImageJunk(line) || isFieldLabel(line) || isLinkRow(line)) return false;
  if (looksLikeProse(line)) return false;
  return (
    isPhone(line) ||
    isSignatureWebsite(line) ||
    isEmailLine(line, senderEmail) ||
    isTitle(line) ||
    isClosing(line) ||
    isTeamSignoff(line) ||
    isLocationList(line) ||
    isCompactSignatureLine(line) ||
    nameStrength(line, senderName) !== null
  );
}

function isGreeting(line: string): boolean {
  return /^(hi|hey|hello|dear|good morning|good afternoon)\b/i.test(line.trim());
}

function isLegalContinuation(line: string): boolean {
  if (isGreeting(line) || line.includes("?")) return false;
  return /recipient|privileged|confidential|attachment|delete the|without delay|prohibited|not the intended|virus|malware|disclaimer|this communication|in its receipt|notify us/i.test(line);
}

/** Trailing "cited in 50,000+ AI answers" marketing lines sit under a real card. */
function isCompanyBoast(line: string): boolean {
  if (line.length < 40 || line.length > 280) return false;
  if (isGreeting(line) || line.includes("?")) return false;
  if (!looksLikeSentence(line) && !looksLikeProse(line)) return false;
  if (/\b(?:cited in|featured in|trusted by|used by|serving)\b/i.test(line) && /\d/.test(line)) return true;
  if (/\d[\d,]*\+?\s+(?:ai answers|customers|companies|businesses|users|pages|listings)/i.test(line)) return true;
  if (/\b(?:chatgpt|perplexity|google ai|ahrefs|g2|capterra)\b/i.test(line) && /\d/.test(line)) return true;
  return false;
}

function isBoilerplate(line: string): boolean {
  const folded = line.toLowerCase();
  if (/^disclaimer$/.test(folded.trim())) return true;
  if (/confidential|privileged|intended recipient|not the intended|virus|malware|mimecast/.test(folded)) return true;
  if (/\bunsubscribe\b|\bemail preferences\b|\bmanage (your )?preferences\b/.test(folded)) return true;
  if (/this (?:e-?mail|message) (?:is|may|relates|was)|you(?:'|’)re (?:receiving|subscribed)|you(?:'|’)ve received/.test(folded)) return true;
  if (/^account id:|^need to refer to this message|^this email relates to your/.test(folded)) return true;
  if (/all rights reserved|produced and distributed|mandatory (?:service|email)|privacy (?:policy|statement)/.test(folded)) return true;
  if (/^important:\s*this e-?mail\b/.test(folded)) return true;
  if (/^need help\??$|support center|to check the status|legal notice/.test(folded) && folded.length < 160) return true;
  if (/privacy policy|privacy notices?|notice at collection|privacy-security|notice-of-data-collection/.test(folded)) return true;
  if (/this email may contain an advertisement/.test(folded)) return true;
  if (/contact us/i.test(folded) && /park way|privacy policy|\b[a-z]{2}\s+\d{5}\b/i.test(folded)) return true;
  return false;
}

function isDepartmentSignoff(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length > 60 || trimmed.includes("?")) return false;
  return /^(?:the\s+)?(?:[A-Z][\w.&'-]*\s+){0,5}(?:Team|Review|Relations|Support|Desk|Security)$/.test(trimmed);
}

function isBookingLine(line: string): boolean {
  return /^(?:book|schedule)\b/i.test(line.trim()) && line.trim().length < 48;
}

function isTeamSignoff(line: string): boolean {
  const folded = line.trim().toLowerCase().replace(/^[-–—]\s*/, "");
  if (folded.length > 48) return false;
  if (/^team\s+\S/.test(folded) && folded.split(/\s+/).length <= 4) return true;
  return /^(?:the\s+)?(?:[a-z0-9][\w.&'-]*\s+){1,4}team$/.test(folded);
}

function isCompanySignoff(line: string, senderName: string): boolean {
  const trimmed = line.trim();
  if (!looksLikeCompany(trimmed)) return false;
  if (nameStrength(trimmed, senderName) === "full" || nameStrength(trimmed, senderName) === "first") return false;
  return /\b(labs?|advisory|capital|partners|group|studio|ventures|holdings|media|solutions|consulting|agency)\b/i.test(
    trimmed,
  );
}

function isFieldLabel(line: string): boolean {
  return /^(?:e-?mail\s*address|emailAddress|email|mobile\s*phone|mobilePhone|phone|cell|direct|office|fax|website|web|linkedin|image)$/i.test(
    line.trim(),
  );
}

function isCredentialLine(line: string): boolean {
  if (line.includes("?") || line.split(/\s+/).length > 18) return false;
  return /\b(crest|ccsk|certified|pecp|pecpcro)\b/i.test(line) || /\b(inc|llc|ltd|corp|company)\.?$/i.test(line.trim());
}

function isGeneratedImageAlt(text: string): boolean {
  return /automatically generated|ai-generated content/i.test(text);
}

function isImageJunk(line: string): boolean {
  const trimmed = line.trim();
  if (/^description\b/i.test(trimmed) || /^logo,/i.test(trimmed) || /^image$/i.test(trimmed)) return true;
  return isGeneratedImageAlt(trimmed);
}

function isLinkRow(line: string): boolean {
  const parts = line.split(/\s*[·•|]\s*/).filter(Boolean);
  return parts.length >= 3 && line.length <= 160 && !line.includes("?");
}

function isSectionHeading(line: string): boolean {
  if (!/:\s*$/.test(line)) return false;
  if (isSlogan(line) || isOfficeLabel(line) || isLocationList(line)) return false;
  // "Upcoming PTO:" sits inside a card. A longer label is a section of the message.
  if (line.trim().split(/\s+/).length <= 3) return false;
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
    // Marketing footers often put one middot link on each line.
    if (prior && /[·•]\s*$/.test(prior) && line.length <= 40 && !looksLikeSentence(line)) {
      out[out.length - 1] = `${prior} ${line}`.trim();
      continue;
    }
    // Word wraps a mailto so "from my" and "name@x.com email." land on two lines.
    if (
      prior &&
      !isFieldLabel(prior) &&
      !/[.!?:"']$/.test(prior) &&
      /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(line)
    ) {
      out[out.length - 1] = `${prior} ${line}`.trim();
      continue;
    }
    out.push(line);
  }
  return out;
}

function expandInlineSignatures(lines: string[], senderName: string, senderEmail: string): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const signOff = splitTrailingSignOff(line, senderName);
    if (signOff) {
      out.push(signOff[0], signOff[1]);
      continue;
    }
    const split = splitInlineSignature(line, senderName, senderEmail);
    if (split) out.push(split[0], split[1]);
    else out.push(line);
  }
  return out;
}

function splitTrailingSignOff(line: string, senderName: string): [string, string] | null {
  const trimmed = line.trim();
  if (trimmed.length < 16) return null;
  const closings = [...CLOSINGS].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  const closing = new RegExp(`^(.*\\S)\\s+((?:${closings})\\s*[,!]\\s+\\S.{0,48})$`, "i").exec(trimmed);
  if (closing) {
    const head = closing[1]!.trim();
    const tail = closing[2]!.trim();
    if (head.length >= 8 && isClosing(tail)) return [head, tail];
  }
  const name = senderName.trim();
  if (name.length >= 5 && !name.includes("@")) {
    const named = new RegExp(`^(.*[?!.])\\s+(${escapeRegExp(name)})$`, "i").exec(trimmed);
    if (named) return [named[1]!.trim(), named[2]!.trim()];
  }
  return null;
}

function splitInlineSignature(line: string, senderName: string, senderEmail: string): [string, string] | null {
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
  const ordered = [...(nameCut > 0 ? [nameCut] : []), ...cuts.filter((index) => index !== nameCut).sort((a, b) => b - a)];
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
  if (hasName && !tail.includes("?") && tail.toLowerCase().startsWith(name) && isInlineCard(tail, senderName)) return true;
  if (Number(hasEmail) + Number(hasPhone) + Number(hasName) < 2) return false;
  let rest = tail;
  if (hasName) rest = rest.replace(new RegExp(escapeRegExp(senderName.trim()), "i"), "");
  rest = rest.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "");
  rest = rest.replace(/(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}/g, "");
  if (senderEmail.trim()) rest = rest.replace(new RegExp(escapeRegExp(senderEmail.trim()), "i"), "");
  return !looksLikeSentence(rest.trim());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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
  return /^(?:mission|core values|our values|connect with us|follow us|find us|driven by)\b/i.test(line.trim());
}

function isTagline(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 12 || trimmed.length > 90) return false;
  if (/[.!?]$/.test(trimmed) || trimmed.includes("?")) return false;
  return /\s[–—-]\s/.test(trimmed);
}

function isPhone(line: string): boolean {
  return phonesFromLine(line).length > 0;
}

function isSignatureWebsite(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (/^https?:\/\//.test(folded) && folded.length > 48) return false;
  if (/privacy|unsubscribe|notice-of-data-collection/.test(folded)) return false;
  if (isWebsite(line)) return true;
  const labeled = line.trim().replace(/^(?:website|web)\s*[:.]?\s*/i, "");
  if (labeled !== line.trim() && isWebsite(labeled)) return true;
  return line.trim().length <= 80 && /\bwww\.[a-z0-9.-]+\.[a-z]{2,}\b/i.test(line);
}

function isWebsite(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (folded.startsWith("http://") || folded.startsWith("https://") || folded.startsWith("www.")) return true;
  return /^[a-z0-9.-]+\.(com|org|net|io|co|ai|app|us|biz|edu)(\/[^\s]*)?$/.test(folded);
}

function isEmailLine(line: string, senderEmail: string): boolean {
  if (line.split(/\s+/).length > 6) return false;
  // "from my name@x.com email." is a sentence, not a contact card.
  if (looksLikeSentence(line) || looksLikeProse(line)) return false;
  const match = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (!match) return false;
  return match[0].toLowerCase() === senderEmail.toLowerCase() || line.split(/\s+/).length <= 4;
}

function isAddress(line: string): boolean {
  if (line.split(/\s+/).length > 18) return false;
  if (/\d+.+\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|suite|ste|fl|floor|apt|unit)\b/i.test(line)) {
    return true;
  }
  if (/^(suite|ste|unit|apt|floor|fl|room|rm)\s+\d+/i.test(line.trim())) return true;
  return /^[A-Za-z .'-]+,\s*([A-Z]{2}|[A-Za-z .']+)\s+\d{5}(-\d{4})?$/.test(line);
}

function isLocationList(line: string): boolean {
  if (/https?:|www\.|[?=&]/i.test(line)) return false;
  const folded = line.toLowerCase().trim();
  if (folded.startsWith("offices:") || folded.startsWith("locations:") || folded.startsWith("office locations")) return true;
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
  if (line.length > 60 || looksLikeFieldSentence(line)) return false;
  const words = line.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length || words.length > 12) return false;
  const titleHits = words.filter((word) => TITLE_WORDS.has(word));
  if (!titleHits.length && !/vice president|head of/i.test(line)) return false;
  const extras = words.filter((word) => !TITLE_WORDS.has(word) && !TITLE_FILLERS.has(word) && word !== "head");
  return extras.length < 2;
}

function looksLikePersonName(line: string): boolean {
  if (isSignaturePlaceholderName(line) || isTitle(line) || isClosing(line)) return false;
  if (/^(?:view|click|see|open|create|explore|download|track|learn|following|posted|dear)\b/i.test(line)) return false;
  if (/^(?:read|review)\b/i.test(line) && line.trim().split(/\s+/).length >= 3) return false;
  if (/\b(llc|inc|ltd|corp|gmbh|plc|company|incorporated)\b/i.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 4 || line.length > 48 || /\d/.test(line)) return false;
  if (looksLikeSentence(line)) return false;
  if (/\b(labs?|advisory|capital|partners|group|studio|ventures|holdings|media|solutions|consulting|agency)\b/i.test(line)) {
    return false;
  }
  return words.every((word) => {
    const token = word.replace(/[.,]/g, "");
    if (token === "&") return true;
    const first = token[0];
    if (!first || !/[A-Za-z]/.test(first)) return false;
    return first === first.toUpperCase() || /^[A-Z]{2,5}$/.test(token);
  });
}

function profileNamesMatch(line: string, senderName: string): boolean {
  const folded = line.toLowerCase().replace(/[,.]+$/g, "").trim();
  const name = senderName.trim().toLowerCase();
  if (name.length < 3 || name.includes("@")) return false;
  return folded === name || (name.includes(" ") && folded.startsWith(name));
}

function looksLikeCompany(line: string): boolean {
  const words = line.split(/\s+/);
  if (words.length < 1 || words.length > 6 || line.length > 48) return false;
  if (looksLikeFieldSentence(line) || isTitle(line) || isPhone(line) || isWebsite(line)) return false;
  const small = new Set(["and", "of", "the", "at", "&", "+"]);
  return words.every((word) => {
    const token = word.replace(/[.,]/g, "");
    const first = token[0];
    return Boolean(first && (first === first.toUpperCase() || small.has(token.toLowerCase())));
  });
}

function looksLikeSentence(line: string): boolean {
  if (!line || isLocationList(line)) return false;
  if (line.length > 90) return true;
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length >= 10) return true;
  if (line.includes("?") && words.length >= 4) return true;
  if (line.includes("!") && words.length >= 6) return true;
  // A quoted close such as Just reply "yes." still ends the sentence.
  const ended = line.replace(/["'”’)\]]+$/g, "");
  return /[.!?]$/.test(ended) && words.length >= 2;
}

function looksLikeFieldSentence(line: string): boolean {
  if (line.length > 70) return true;
  const words = line.split(/\s+/);
  if (words.length >= 8) return true;
  if ((line.includes("!") || line.includes("?")) && words.length >= 4) return true;
  return line.endsWith(".") && words.length >= 5;
}

function isClosing(line: string): boolean {
  const folded = line.toLowerCase().replace(/\s+/g, " ").trim();
  const bare = folded.replace(/[,.!\s]+$/g, "");
  if (CLOSINGS.includes(bare)) return true;
  if (CLOSINGS.includes(folded.replace(/\s*(?:&|and)\s*/g, " ").replace(/\s+/g, " "))) return true;
  const split = /^([a-z][a-z ]*?)\s*[,\-–—!]\s*(\S.*)$/.exec(folded);
  if (!split) return false;
  const lead = split[1]!.trim();
  const rest = split[2]!.replace(/[,.!\s]+$/g, "").trim();
  if (!CLOSINGS.includes(lead)) return false;
  if (isTeamSignoff(rest) || isDepartmentSignoff(rest)) return true;
  const words = rest.split(" ").filter(Boolean);
  return words.length >= 1 && words.length <= 3 && !/\d|@/.test(rest);
}

function isDeviceFooter(line: string): boolean {
  const folded = line.toLowerCase();
  return folded.startsWith("sent from my ") || folded.startsWith("get outlook for ") || folded === "sent from gmail";
}

function isSignaturePlaceholderName(name: string): boolean {
  const folded = name.trim().toLowerCase().replace(/[•∙·]/g, "·").replace(/\s+/g, " ");
  return folded === "title · company";
}

const PHONE_RE = /(?:\+\d{1,3}[\s.\-‑–—]?)?\(?\d{3}\)?[\s.\-‑–—]*\d{3}[\s.\-‑–—]*\d{4}\b/g;

function phonesFromLine(line: string): { value: string; rank: number }[] {
  line = line.replace(/^[\p{Extended_Pictographic}\p{So}\s]+/u, "");
  if (line.split(/\s+/).length > 40) return [];
  if (line.split(/\s+/).length > 14 && !/\b(mobile|office|cell|direct|fax)\b/i.test(line)) return [];
  if (/privacy act|u\.?s\.?c\.?|notice:|confidential/i.test(line)) return [];
  const found: { value: string; rank: number }[] = [];
  const add = (raw: string, rank: number) => {
    const value = raw.trim().replace(/[.,;]+$/, "");
    const digits = value.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) return;
    if (!/[()\-+.]/.test(value) && rank > 2) return;
    if (found.some((item) => item.value.replace(/\D/g, "") === digits)) return;
    found.push({ value, rank });
  };
  for (const match of line.matchAll(/(?:mobile|cell|direct|office|tel|phone)\s*[:.]?\s*(\+?\d[\d\s().-]{8,}\d)/gi)) {
    const label = match[0].slice(0, 6).toLowerCase();
    const rank = /mobile|cell/.test(label) ? 0 : /direct/.test(label) ? 1 : 2;
    add(match[1] ?? "", rank);
  }
  for (const match of line.matchAll(/(?:^|[\s|])([tcm])\s+(\+?\d[\d\s().-]{8,}\d)/gi)) {
    const rank = match[1]?.toLowerCase() === "t" ? 2 : 0;
    add(match[2] ?? "", rank);
  }
  for (const match of line.matchAll(PHONE_RE)) add(match[0], 3);
  return found;
}

function websiteFromLine(line: string, senderEmail: string): string {
  const found: string[] = [];
  for (const match of line.matchAll(/https?:\/\/[^\s<>"']+|www\.[^\s<>"']+/gi)) {
    const url = normalizeWebsite(match[0].replace(/[),.;]+$/g, ""));
    const host = hostOfUrl(url);
    if (!host || skippedHost(host)) continue;
    found.push(url);
  }
  if (!found.length && isWebsite(line)) {
    const url = normalizeWebsite(line.replace(/[),.;]+$/g, ""));
    const host = hostOfUrl(url);
    if (host && !skippedHost(host)) found.push(url);
  }
  if (!found.length) return "";
  const domain = senderEmail.split("@")[1]?.trim().toLowerCase().replace(/\.$/, "") ?? "";
  return found.find((url) => sameOrg(hostOfUrl(url), domain)) ?? found[0]!;
}

function hostOfUrl(value: string): string {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

function skippedHost(host: string): boolean {
  return SKIP_HOSTS.some((item) => host === item || host.endsWith(`.${item}`));
}

function sameOrg(host: string, emailDomain: string): boolean {
  if (!host || !emailDomain) return false;
  return host === emailDomain || host.endsWith(`.${emailDomain}`) || emailDomain.endsWith(`.${host}`);
}

function normalizeWebsite(line: string): string {
  const value = line.trim();
  const match = value.match(/https?:\/\/[^\s]+/i);
  if (match) return match[0];
  if (value.toLowerCase().startsWith("www.")) return `https://${value}`;
  if (!value.includes("://")) return `https://${value}`;
  return value;
}

/** Text in the body, with hidden preheaders removed. A document title does not count. */
function messageBeforeTable(html: string): string {
  const body = html.split(/<body\b[^>]*>/i)[1] ?? html;
  return body.replace(
    /<(div|span|p)\b[^>]*style\s*=\s*(["'])[^"']*(?:display\s*:\s*none|max-height\s*:\s*0)[^"']*\2[^>]*>[\s\S]*?<\/\1>/gi,
    " ",
  );
}

function htmlToPlain(html: string): string {
  let value = promoteAltText(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, " ");
  value = value.replace(/[\r\n]+/g, " ");
  value = value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeBasic(value)
    .replace(/\u00a0/g, " ")
    .replace(/[^\S\n]+/g, " ");
}

function decodeBasic(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function plainLength(html: string): number {
  return htmlToPlain(html).replace(/\s+/g, " ").trim().length;
}

function tagStartBefore(html: string, index: number): number {
  const from = Math.max(0, index - 240);
  const slice = html.slice(from, index);
  const open = slice.lastIndexOf("<");
  return open >= 0 ? from + open : index;
}

function lastIndexOfCompact(needle: string, text: string): number {
  const want = [...needle];
  if (want.length < 3) return -1;
  let lastMatch = -1;
  let n = 0;
  let matchStart = -1;
  for (let i = 0; i < text.length; i++) {
    const lower = (text[i] ?? "").toLowerCase();
    if (!/[a-z0-9]/i.test(lower)) continue;
    if (lower === want[n]) {
      if (n === 0) matchStart = i;
      n += 1;
      if (n === want.length) {
        lastMatch = matchStart;
        n = 0;
        matchStart = -1;
      }
    } else if (lower === want[0]) {
      matchStart = i;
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

function normalize(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
