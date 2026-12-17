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
];

const SKIP_HOSTS = [
  "linkedin.com", "lnkd.in", "twitter.com", "x.com", "facebook.com", "instagram.com", "tiktok.com",
  "youtube.com", "youtu.be", "calendly.com", "google.com", "goo.gl", "gmail.com", "googlemail.com",
  "outlook.com", "hotmail.com", "yahoo.com", "icloud.com",
];

/** Turn an image alt into text so a logo name can count as a signature line. */
export function promoteAltText(html: string): string {
  return html.replace(/<img\b([^>]*)>/gi, (_tag, attrs: string) => {
    const alt = /alt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const text = (alt?.[1] ?? alt?.[2] ?? alt?.[3] ?? "").trim();
    if (text.length < 2 || /^image\d|^logo$|^icon$|^signature$/i.test(text)) return " ";
    return ` ${text} `;
  });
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
    const taughtPeel = peelTaughtSignature(text, taught, hints);
    if (taughtPeel) return taughtPeel;
  }

  const senderName = hints.senderName ?? "";
  const senderEmail = hints.senderEmail ?? "";
  const lines = expandInlineSignatures(reflowSignatureLines(normalize(text).split("\n")), senderName, senderEmail);
  const dash = peelDashSignature(lines, senderName, senderEmail);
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
    // A logo alt often sits on the last line, under the real anchors.
    if (!seenAnchor) {
      if (role === "decoration" && decorations < 2) {
        decorations += 1;
        continue;
      }
      break;
    }
    if (role === "body") break;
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
  if (!signatureScore(signature, senderName, senderEmail).pass) return { body: text.trim(), signature: "" };
  return { body, signature };
}

export type SignatureScore = { score: number; kinds: number; pass: boolean; closing: boolean };

/** A guessed block needs two kinds of contact fact, or a closing plus a name. */
export function signatureScore(signature: string, senderName = "", senderEmail = ""): SignatureScore {
  const lines = signature.split("\n").map((line) => line.trim()).filter(Boolean);
  let score = 0;
  const kinds = new Set<string>();
  let closing = false;
  for (const line of lines) {
    const part = scoreLine(line, senderName, senderEmail);
    score += part.points;
    for (const kind of part.kinds) kinds.add(kind);
    if (part.closing) closing = true;
  }
  const pass =
    (score >= SCORE_MIN && kinds.size >= KIND_MIN) ||
    (closing && kinds.has("name") && score >= 2) ||
    (closing && (kinds.has("email") || kinds.has("phone")) && score >= 3);
  return { score, kinds: kinds.size, pass, closing };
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
  if (earliest < 0) return null;
  earliest = includeLeadingSignOff(html, earliest);
  const visible = html.slice(0, earliest);
  const signature = html.slice(earliest);
  if (plainLength(visible) < MIN_VISIBLE && !/z8l-signature/i.test(signature)) return null;
  return { visible, signature };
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
  // A closing with its own margin is a paragraph of the message, not the sign-off.
  if (/margin/i.test(open)) return marker;
  const between = htmlToPlain(before.slice(tag, start)).trim();
  const cut = between ? start : tag;
  if (plainLength(html.slice(0, cut)) < MIN_VISIBLE) return marker;
  return cut;
}

function tableCut(html: string, hints: PeelHints): { visible: string; signature: string } | null {
  const re = /<table\b[^>]*>[\s\S]*?<\/table>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const block = match[0];
    if (!/mailto:|tel:/i.test(block)) continue;
    const text = htmlToPlain(block);
    if (!signatureScore(text, hints.senderName ?? "", hints.senderEmail ?? "").pass) continue;
    const start = match.index;
    if (plainLength(html.slice(0, start)) < MIN_VISIBLE) continue;
    return { visible: html.slice(0, start), signature: html.slice(start) };
  }
  return null;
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
  const knownLines = known.split("\n").map((line) => line.trim()).filter((line) => compactForMatch(line).length >= 4);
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
  let gap = false;
  for (let i = anchor - 1; i >= 0; i--) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) {
      if (gap) break;
      gap = true;
      continue;
    }
    const knownHit = knownLines.some((knownLine) => lineMatchesKnown(trimmed, knownLine));
    if (hints.exactSignature && !knownHit) break;
    if (lineRole(trimmed, senderName, senderEmail) === "body" && !knownHit) {
      break;
    }
    start = i;
    gap = false;
  }

  let end = anchor;
  gap = false;
  for (let i = anchor + 1; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) {
      if (gap) break;
      gap = true;
      continue;
    }
    const knownHit = knownLines.some((knownLine) => lineMatchesKnown(trimmed, knownLine));
    const role = lineRole(trimmed, senderName, senderEmail);
    if (hints.exactSignature && !knownHit) break;
    if (gap && role === "body" && !knownHit) break;
    if (role === "body" && !knownHit) break;
    end = i;
    gap = false;
  }

  const tail = lines.slice(end + 1).join("\n").trim();
  const body = [lines.slice(0, start).join("\n").trim(), tail].filter(Boolean).join("\n\n");
  const signature = lines.slice(start, end + 1).join("\n").trim();
  const marked = compactForMatch(known).includes(compactForMatch(signature));
  if (body.length < MIN_VISIBLE || signature.length < (marked ? 4 : 12)) return null;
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
  if (isSlogan(line) || isSignatureFooter(line)) {
    points += 1;
    kinds.push("footer");
  }
  const closing = kinds.length === 0 && isClosing(line);
  if (closing) points += 1;
  return { points, kinds, closing };
}

function nameStrength(line: string, senderName: string): "full" | "first" | "shaped" | null {
  const folded = line.toLowerCase().replace(/[,.]+$/g, "").trim();
  const name = senderName.trim().toLowerCase();
  if (name.length >= 3 && !name.includes("@")) {
    if (folded === name || (name.includes(" ") && folded.startsWith(name))) return "full";
    const first = name.split(/\s+/)[0] ?? "";
    if (first.length >= 3 && folded === first) return "first";
  }
  if (looksLikePersonName(line)) return "shaped";
  return null;
}

type LineRole = "anchor" | "closing" | "decoration" | "body";

function lineRole(line: string, senderName: string, senderEmail: string): LineRole {
  if (isDeviceFooter(line) || isSignatureFooter(line) || isSlogan(line)) return "anchor";
  if (isClosing(line)) return "closing";
  if (isSectionHeading(line)) return "body";
  if (isPhone(line) || isSignatureWebsite(line) || isAddress(line) || isCompactSignatureLine(line)) return "anchor";
  if (nameStrength(line, senderName) || isTitle(line) || isLocationList(line) || isOfficeLabel(line)) return "anchor";
  if (isEmailLine(line, senderEmail)) return "anchor";
  if (looksLikeSentence(line)) return "body";
  if (line.length <= 80 && !line.includes("?")) return "decoration";
  return "body";
}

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

function expandInlineSignatures(lines: string[], senderName: string, senderEmail: string): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const split = splitInlineSignature(line, senderName, senderEmail);
    if (split) out.push(split[0], split[1]);
    else out.push(line);
  }
  return out;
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
  return /^(mission|core values|our values|connect with us|follow us|find us)\b/i.test(line.trim());
}

function isPhone(line: string): boolean {
  return phonesFromLine(line).length > 0;
}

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
  if (isSignaturePlaceholderName(line) || isTitle(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 4 || line.length > 48 || /\d/.test(line)) return false;
  if (looksLikeSentence(line)) return false;
  return words.every((word) => {
    const token = word.replace(/[.,]/g, "");
    const first = token[0];
    return Boolean(first && (first === first.toUpperCase() || token === "&" || /^[A-Z]{2,5}$/.test(token)));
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
  return /[.!?]$/.test(line) && words.length >= 2;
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

const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/g;

function phonesFromLine(line: string): { value: string; rank: number }[] {
  if (line.split(/\s+/).length > 14) return [];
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

function htmlToPlain(html: string): string {
  const value = promoteAltText(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeBasic(value).replace(/\u00a0/g, " ");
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
