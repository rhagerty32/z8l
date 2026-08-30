const CONSUMER_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "aol.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "mail.com",
  "zoho.com",
  "fastmail.com",
  "hey.com",
]);

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function domainOf(email: string): string | null {
  const parts = normalizeEmail(email).split("@");
  if (parts.length !== 2) return null;
  const domain = parts[1] ?? "";
  return domain.includes(".") ? domain : null;
}

export function isValidEmail(email: string): boolean {
  const value = normalizeEmail(email);
  const at = value.indexOf("@");
  if (at <= 0) return false;
  return domainOf(value) !== null;
}

export function workDomains(fromAccountEmails: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const email of fromAccountEmails) {
    const domain = domainOf(email);
    if (!domain || CONSUMER_DOMAINS.has(domain) || seen.has(domain)) continue;
    seen.add(domain);
    result.push(domain);
  }
  return result.sort();
}

/** You stay on the right. Teammates join you only when the thread has an outsider. */
export function isOutgoing(args: {
  sender: string;
  participants: string[];
  selfEmails: Iterable<string>;
  teamEmails: Iterable<string>;
}): boolean {
  const from = normalizeEmail(args.sender);
  const selves = new Set([...args.selfEmails].map(normalizeEmail));
  if (selves.has(from)) return true;
  const team = new Set([...args.teamEmails].map(normalizeEmail));
  const room = new Set([...args.participants.map(normalizeEmail), from]);
  const hasOutsider = [...room].some((email) => !selves.has(email) && !team.has(email));
  if (!hasOutsider) return false;
  return team.has(from);
}
