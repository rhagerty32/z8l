import { addressParser, decodeWords } from "postal-mime";

export type MailboxAddr = { name: string | null; email: string };

/** One parsed From-style header. `email` is empty when the header held a name but no usable address. */
export type ParsedSender = { name: string; email: string };

type RawAddress = { name?: string; address?: string };

function decoded(value: string): string {
  try {
    return decodeWords(value);
  } catch {
    return value;
  }
}

/**
 * Display name as people read it: encoded words decoded, whitespace collapsed,
 * and one pair of wrapping single quotes removed (Google Groups writes `'Jane Doe'`).
 */
export function cleanDisplayName(raw: string): string {
  let name = decoded(raw).replace(/\s+/g, " ").trim();
  const quoted = /^'(.+)'$/.exec(name);
  if (quoted && !quoted[1]!.includes("'")) name = quoted[1]!.trim();
  return name;
}

/** `Alice Ng via Eng` -> `Alice Ng`. Leaves names alone when nothing comes before "via". */
export function withoutVia(name: string): string {
  const match = /^(.*\S)\s+via\s+\S.*$/i.exec(name);
  return match ? cleanDisplayName(match[1]!) : name;
}

function flat(raw: string): RawAddress[] {
  if (!raw.trim()) return [];
  try {
    return addressParser(raw, { flatten: true }) as RawAddress[];
  } catch {
    return [];
  }
}

/** Every mailbox in an address list, groups flattened, `;` accepted, entries without an `@` dropped. */
export function parseList(raw: string): MailboxAddr[] {
  const results: MailboxAddr[] = [];
  for (const item of flat(raw)) {
    const email = (item.address ?? "").trim().toLowerCase();
    if (!email.includes("@")) continue;
    const name = cleanDisplayName(item.name ?? "");
    results.push({ name: name || null, email });
  }
  return results;
}

export function parseMailbox(raw: string): MailboxAddr | null {
  return parseList(raw)[0] ?? null;
}

/**
 * A From header that may not hold an address (`MAILER-DAEMON`, `"Jane Doe" <>`).
 * The name survives so the message can still say who it was from.
 */
export function parseSender(raw: string): ParsedSender | null {
  const first = flat(raw)[0];
  if (!first) return null;
  const email = (first.address ?? "").trim().toLowerCase();
  const name = cleanDisplayName(first.name ?? "");
  if (email.includes("@")) return { name, email };
  return name ? { name, email: "" } : null;
}
