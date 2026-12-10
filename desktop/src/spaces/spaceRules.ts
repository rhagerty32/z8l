import type { SpaceKeywordRule, SpaceRules } from "./spaceTypes";

/** Lowercase, trim, drop a `mailto:` and angle brackets. */
export function normalizeAddress(raw: string): string {
  let value = raw.trim().toLowerCase();
  if (value.startsWith("mailto:")) value = value.slice(7);
  const angle = /<([^>]+)>/.exec(value);
  if (angle) value = angle[1].trim();
  return value;
}

export function domainOf(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 0 ? "" : email.slice(at + 1).toLowerCase();
}

const HOST = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

/** A public-looking host name. No IPs, no `localhost`, no single labels. */
export function isValidDomain(domain: string): boolean {
  if (!HOST.test(domain)) return false;
  if (/^\d+(\.\d+){3}$/.test(domain)) return false;
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  return /^[a-z]{2,}$/.test(tld) || /^xn--/.test(tld);
}

export function isValidEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at <= 0) return false;
  const local = email.slice(0, at);
  if (!/^[a-z0-9._%+'-]+$/i.test(local)) return false;
  return isValidDomain(email.slice(at + 1));
}

/** `@evolutionpgs.com`, `evolutionpgs.com` or `https://evolutionpgs.com/x` -> `evolutionpgs.com`. Null when it is not a domain. */
export function parseDomainInput(raw: string): string | null {
  let value = raw.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "").replace(/^www\./, "");
  value = value.replace(/[/?#].*$/, "");
  if (value.startsWith("@")) value = value.slice(1);
  if (value.includes("@")) value = domainOf(value);
  return isValidDomain(value) ? value : null;
}

export function parseEmailInput(raw: string): string | null {
  const value = normalizeAddress(raw);
  return isValidEmail(value) ? value : null;
}

/**
 * An exclusion is a full address, `@domain` or a bare local part with a trailing `@`
 * (`noreply@`, which matches that mailbox on every domain).
 */
export function parseExclusionInput(raw: string): string | null {
  const value = normalizeAddress(raw);
  if (!value) return null;
  if (value.startsWith("@")) {
    const domain = parseDomainInput(value);
    return domain ? `@${domain}` : null;
  }
  if (value.endsWith("@")) {
    const local = value.slice(0, -1);
    return /^[a-z0-9._%+'-]+$/.test(local) ? value : null;
  }
  if (isValidEmail(value)) return value;
  const domain = parseDomainInput(value);
  return domain ? `@${domain}` : null;
}

/** `label: Clients/EPGS`, `subject: RevPASS` or plain words (a keyword rule). */
export function parseKeywordRuleInput(raw: string): SpaceKeywordRule | null {
  const value = raw.trim();
  if (!value) return null;
  const match = /^(label|subject|keyword)\s*[:=]\s*(.+)$/i.exec(value);
  if (match) {
    const text = match[2].trim().replace(/^["“]|["”]$/g, "").trim();
    if (!text) return null;
    return { kind: match[1].toLowerCase() as SpaceKeywordRule["kind"], value: text };
  }
  return { kind: "keyword", value: value.replace(/^["“]|["”]$/g, "").trim() };
}

export function keywordRuleLabel(rule: SpaceKeywordRule): string {
  if (rule.kind === "label") return `Label: ${rule.value}`;
  if (rule.kind === "subject") return `Subject has “${rule.value}”`;
  return `Mentions “${rule.value}”`;
}

export function domainMatches(email: string, domain: string): boolean {
  const host = domainOf(email);
  return host === domain || host.endsWith(`.${domain}`);
}

export function exclusionMatches(email: string, exclusion: string): boolean {
  if (exclusion.startsWith("@")) return domainMatches(email, exclusion.slice(1));
  if (exclusion.endsWith("@")) return email.startsWith(exclusion);
  return email === exclusion;
}

export function isExcluded(email: string, rules: Pick<SpaceRules, "exclusions">): string | null {
  for (const exclusion of rules.exclusions) if (exclusionMatches(email, exclusion)) return exclusion;
  return null;
}

/** How an address is in the Space, ignoring exclusions. */
export function includedBy(email: string, rules: Pick<SpaceRules, "domains" | "emails">): { kind: "email" } | { kind: "domain"; domain: string } | null {
  if (rules.emails.includes(email)) return { kind: "email" };
  for (const domain of rules.domains) if (domainMatches(email, domain)) return { kind: "domain", domain };
  return null;
}

/** In the Space: included by a rule and not excluded. */
export function isMemberAddress(email: string, rules: SpaceRules): boolean {
  return includedBy(email, rules) !== null && isExcluded(email, rules) === null;
}

/** Meeting note-takers. Their recaps show on the timeline, never as people. */
const NOTETAKER_DOMAINS = ["read.ai", "otter.ai", "fireflies.ai", "fathom.video", "tldv.io"];
const NOTETAKER_ADDRESSES = new Set(["gemini-notes@google.com", "meetings-noreply@google.com"]);

/** Senders that never owe anyone a reply and are not people (no-reply, notifications, note-takers). */
export function isAutomatedAddress(email: string): boolean {
  const lower = email.toLowerCase();
  const at = lower.indexOf("@");
  const local = lower.slice(0, at);
  const domain = lower.slice(at + 1);
  if (NOTETAKER_ADDRESSES.has(lower)) return true;
  if (NOTETAKER_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;
  return /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounce[s]?|billing|alerts?|calendar-notification)([+._-].*)?$/.test(local);
}

/** Same rules, sorted and de-duplicated, so two edits compare equal. */
export function sanitizeRules(rules: SpaceRules): SpaceRules {
  const uniq = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
  const seen = new Set<string>();
  const keywordRules = rules.keywordRules.filter((rule) => {
    const key = `${rule.kind}:${rule.value.toLowerCase()}`;
    if (!rule.value.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    domains: uniq(rules.domains.map((d) => parseDomainInput(d) ?? "")),
    emails: uniq(rules.emails.map((e) => parseEmailInput(e) ?? "")),
    exclusions: uniq(rules.exclusions.map((e) => parseExclusionInput(e) ?? "")),
    keywordRules,
  };
}

export function hasAnyRule(rules: SpaceRules): boolean {
  return rules.domains.length + rules.emails.length + rules.keywordRules.length > 0;
}

/** "2 domains · 1 email" for the Properties rail. */
export function rulesSummary(rules: SpaceRules): string {
  const parts: string[] = [];
  if (rules.domains.length) parts.push(`${rules.domains.length} ${rules.domains.length === 1 ? "domain" : "domains"}`);
  if (rules.emails.length) parts.push(`${rules.emails.length} ${rules.emails.length === 1 ? "email" : "emails"}`);
  if (rules.keywordRules.length) parts.push(`${rules.keywordRules.length} ${rules.keywordRules.length === 1 ? "rule" : "rules"}`);
  return parts.join(" · ") || "No rules yet";
}
