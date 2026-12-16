import { isSignaturePlaceholderName, richerName } from "./person";
import type { NameSource, Person } from "./types";

/** Higher wins. Same order as the main process (electron/personNames.ts). */
const NAME_RANK: Record<NameSource, number> = {
  local: 1,
  mention: 2,
  signature: 3,
  other: 4,
  header: 5,
  contact: 6,
};

/** Older caches have no `nameSource`. A real-looking name there is only as trusted as a name someone else typed. */
function nameSourceOf(person: Pick<Person, "name" | "email" | "nameSource">): NameSource {
  if (person.nameSource) return person.nameSource;
  const trimmed = person.name.trim();
  const local = person.email.split("@")[0] ?? person.email;
  return !trimmed || trimmed === person.email || trimmed === local ? "local" : "mention";
}

export type ProfileOptions = {
  /** The person is the account owner (or a send-as alias). Their name is never taken from a signature. */
  isSelf?: boolean;
};

export type PersonProfile = {
  inferredName: string;
  title: string;
  company: string;
  phone: string;
  website: string;
  address: string;
};

export function emptyProfile(): PersonProfile {
  return { inferredName: "", title: "", company: "", phone: "", website: "", address: "" };
}

export function hasSignatureDetails(person: Person): boolean {
  return Boolean(person.title || person.company || person.phone || person.website || person.address);
}

export function applyingProfile(
  person: Person,
  profile: PersonProfile,
  signature = "",
  options: ProfileOptions = {},
): Person {
  const inferred = isSignaturePlaceholderName(profile.inferredName) ? "" : profile.inferredName;
  const current =
    person.nameLocked || !isSignaturePlaceholderName(person.name)
      ? person.name
      : person.email.split("@")[0] || person.name;
  // A signature is only a guess at a name. It never replaces a name from a stronger source
  // (the sender's own From header, a Google contact) and never renames the account owner.
  const signatureMayRename =
    !options.isSelf && NAME_RANK[nameSourceOf(person)] <= NAME_RANK.signature;
  const name =
    person.nameLocked || !inferred || !signatureMayRename ? current : richerName(current, inferred, person.email);
  return {
    ...person,
    name,
    initials: person.nameLocked ? person.initials : initialsFromName(name),
    title: person.title || profile.title || undefined,
    company: person.company || profile.company || undefined,
    phone: person.phone || profile.phone || undefined,
    website: person.website || profile.website || undefined,
    address: person.address || profile.address || undefined,
    signatureText: person.signatureText || signature || undefined,
  };
}

export function parseProfile(signature: string, senderName: string, senderEmail: string): PersonProfile {
  const lines = signature
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => line && !isClosing(line) && !isDeviceFooter(line));
  const profile = emptyProfile();
  const addressParts: string[] = [];
  for (const line of lines) {
    if (!profile.phone) {
      const phone = phoneFromLine(line);
      if (phone) {
        profile.phone = phone;
        const site = websiteFromLine(line, senderEmail);
        if (site && !profile.website) profile.website = site;
        continue;
      }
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
      (namesMatch(line, senderName) || looksLikePersonName(line))
    ) {
      profile.inferredName = line;
      continue;
    }
    if (!profile.title && isTitle(line)) {
      profile.title = line;
      continue;
    }
    if (!profile.company && looksLikeCompany(line)) {
      profile.company = line;
    }
  }
  if (addressParts.length) profile.address = dedupeAddressParts(addressParts).join(", ");
  if (!profile.inferredName && looksLikePersonName(senderName) && !isSignaturePlaceholderName(senderName)) {
    profile.inferredName = senderName;
  }
  return profile;
}

/** Drop a repeated address line, and a line that is only part of another line (city/state/zip again). */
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

function initialsFromName(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "?";
}

const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/;

function phoneFromLine(line: string): string | null {
  const labeled = line.match(
    /(?:tel|phone|mobile|cell|direct|office)\s*[:.]?\s*(\+?\d[\d\s().-]{8,}\d)/i,
  );
  const candidate = labeled?.[1] ?? line.match(PHONE_RE)?.[0];
  if (!candidate) return null;
  const value = candidate.trim().replace(/[.,;]+$/, "");
  const digits = value.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  if (!labeled && !/[()\-+.]/.test(value)) return null;
  return value;
}

function isPhone(line: string): boolean {
  return phoneFromLine(line) !== null;
}

const SKIP_HOSTS = [
  "linkedin.com",
  "lnkd.in",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "calendly.com",
  "google.com",
  "goo.gl",
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "yahoo.com",
  "icloud.com",
];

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

/** A website written in a signature line. Social and mailbox hosts are skipped. */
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

function isWebsite(line: string): boolean {
  const folded = line.trim().toLowerCase();
  if (folded.startsWith("http://") || folded.startsWith("https://") || folded.startsWith("www.")) return true;
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/[^\s]*)?$/.test(folded);
}

function normalizeWebsite(line: string): string {
  const value = line.trim();
  const match = value.match(/https?:\/\/[^\s]+/i);
  if (match) return match[0];
  if (value.toLowerCase().startsWith("www.")) return `https://${value}`;
  if (!value.includes("://")) return `https://${value}`;
  return value;
}

function isEmailLine(line: string, senderEmail: string): boolean {
  const match = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (!match) return false;
  return match[0].toLowerCase() === senderEmail.toLowerCase() || line.split(/\s+/).length <= 3;
}

function isAddress(line: string): boolean {
  if (/\d+.+\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|suite|ste|fl|floor|apt|unit)\b/i.test(line)) {
    return true;
  }
  return /^[A-Za-z .'-]+,\s*([A-Z]{2}|[A-Za-z .']+)\s+\d{5}(-\d{4})?$/.test(line);
}

function isTitle(line: string): boolean {
  const folded = line.toLowerCase();
  const keywords = [
    "ceo", "cto", "cfo", "coo", "founder", "co-founder", "president", "director",
    "manager", "engineer", "designer", "partner", "principal", "counsel", "attorney",
    "analyst", "specialist", "coordinator", "consultant", "architect", "lead",
    "head of", "vp ", "vice president", "managing", "officer",
  ];
  return keywords.some((word) => folded.includes(word)) && line.length <= 60 && !looksLikeSentence(line);
}

function looksLikePersonName(line: string): boolean {
  if (isSignaturePlaceholderName(line)) return false;
  if (isTitle(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 4 || line.length > 40 || /\d/.test(line)) return false;
  if (looksLikeSentence(line)) return false;
  return words.every((word) => !word[0] || word[0] === word[0].toUpperCase() || word === "&");
}

function namesMatch(line: string, senderName: string): boolean {
  const folded = line.toLowerCase();
  const name = senderName.trim().toLowerCase();
  if (name.length < 3 || name.includes("@")) return false;
  return folded === name || (name.includes(" ") && folded.startsWith(name));
}

function looksLikeCompany(line: string): boolean {
  const words = line.split(/\s+/);
  if (words.length < 1 || words.length > 6 || line.length > 48) return false;
  if (looksLikeSentence(line) || isTitle(line) || isPhone(line) || isWebsite(line)) return false;
  const small = new Set(["and", "of", "the", "at", "&", "+"]);
  return words.every((word) => {
    const token = word.replace(/[.,]/g, "");
    const first = token[0];
    return Boolean(first && (first === first.toUpperCase() || small.has(token.toLowerCase())));
  });
}

function looksLikeSentence(line: string): boolean {
  if (line.length > 70) return true;
  const words = line.split(/\s+/);
  if (words.length >= 8) return true;
  if (line.includes("!") && words.length >= 4) return true;
  if (line.includes("?") && words.length >= 4) return true;
  return line.endsWith(".") && words.length >= 5;
}

const CLOSINGS = [
  "thanks", "thank you", "thanks again", "thanks so much", "many thanks", "best", "best regards", "kind regards",
  "warm regards", "regards", "cheers", "sincerely", "sincerely yours", "warmly", "take care", "talk soon",
  "all the best", "thanks regards", "thank u", "thx", "ty", "respectfully", "yours", "yours truly", "cordially",
];

/**
 * A sign-off, alone ("Thanks,") or with the sender's name on the same line ("Thanks,Dean", "Best - Jordan").
 * Older builds read "Thanks,Dean" as a company, so the popover said "Project Manager · Thanks,Dean".
 */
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
