import type { Message, Person } from "./types.ts";

const CREDENTIAL = /^(md|m\.d\.|phd|ph\.d\.|dds|dmd|cpa|esq|esq\.|jd|j\.d\.|mba|pe|rn|np|pa|cfa|cfp|pmp|jr|jr\.|sr|sr\.|ii|iii|iv)$/i;
const HONORIFICS = new Set(["dr", "mr", "mrs", "ms", "miss", "mx", "prof", "professor", "sir", "rev"]);

/** `Doe, Jane` -> `Jane Doe`. Anything that is not a plain "Last, First" pair is returned as is. */
export function naturalOrder(name: string): string {
  const flat = name.replace(/\s+/g, " ").trim();
  // "Hagerty, Ryan (Spot)": the trailing note is not part of the name.
  const core = flat.replace(/\s*\([^)]*\)$/, "");
  const pair = /^([^,()]+),\s*([^,()]+)$/.exec(core);
  if (!pair) return flat;
  const last = pair[1]!.trim();
  const first = pair[2]!.trim();
  const words = (value: string) => value.split(" ").filter(Boolean);
  if (words(last).length > 3 || words(first).length > 3) return flat;
  if (words(first).some((word) => CREDENTIAL.test(word.replace(/[.,]+$/, "")))) return flat;
  return `${first} ${last}`;
}

/** Initials from the first two words, ignoring quotes, brackets and other leading punctuation. */
export function initialsFrom(name: string): string {
  let parts = naturalOrder(name)
    .split(/\s+/)
    .map((part) => part.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  // "Dr. Amy Lee" is AL, not DA.
  if (parts.length > 1 && HONORIFICS.has(parts[0]!.toLowerCase().replace(/\.$/, ""))) parts = parts.slice(1);
  const letters = parts.slice(0, 2).map((part) => [...part][0] ?? "");
  return letters.join("").toUpperCase() || "?";
}

/** First name for greetings. Reads `Last, First`, skips titles like Dr. and credentials after a comma. */
export function givenNameFrom(name: string): string {
  const junk = new Set([
    "regards",
    "thanks",
    "thank",
    "best",
    "cheers",
    "sent",
    "from",
    "hello",
    "hi",
  ]);
  const clean = (token: string) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.']+$/gu, "").replace(/^'+|'+$/g, "");
  const ordered = naturalOrder(name);
  const parts = ordered.split(",").map((part) => part.trim());
  for (const part of parts) {
    const tokens = part.split(/\s+/).filter(Boolean);
    for (const raw of tokens) {
      if (raw.includes("@")) break;
      const token = clean(raw);
      const folded = token.toLowerCase().replace(/\.$/, "");
      if (HONORIFICS.has(folded)) continue;
      if (junk.has(folded)) break;
      if (token.length >= 2) return token;
      break;
    }
  }
  return clean(ordered.split(/\s+/)[0] ?? ordered) || name;
}

/** Same address pattern as electron `looksSharedSender`: a no-reply or notification mailbox. */
const SHARED_ADDRESS = /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?)([._+@-]|$)/i;

export function looksSharedAddress(email: string): boolean {
  return SHARED_ADDRESS.test(email);
}

/**
 * Shared senders (mailing lists, notification services) write a different name on each message,
 * so the name belongs to the message, not the address.
 */
export function isSharedSender(
  person: Pick<Person, "seenNames"> | undefined,
  message: Pick<Message, "fromShared"> & { from?: string },
): boolean {
  return (
    Boolean(message.fromShared) ||
    (person?.seenNames?.length ?? 0) >= 2 ||
    Boolean(message.from && looksSharedAddress(message.from))
  );
}

/**
 * The name to print on a message bubble. A manual rename wins. On a shared sender the name
 * from this message's own From header wins. Otherwise it is the address book name.
 */
export function bubbleName(message: Pick<Message, "from" | "fromName" | "fromShared">, person: Person | undefined): string {
  if (person?.nameLocked && person.name.trim()) return person.name;
  const own = message.fromName?.trim();
  if (own && (isSharedSender(person, message) || !person?.name.trim() || message.from.startsWith("unknown:"))) return own;
  if (person?.name.trim()) return person.name;
  return own || message.from;
}

/** Everything that counts as "me": the account, its send-as aliases and the signed-in Google address. */
export function selfEmailSet(
  account: { email: string; selfEmails?: string[] } | null | undefined,
  googleEmail?: string | null,
): Set<string> {
  const set = new Set<string>();
  for (const email of [account?.email, ...(account?.selfEmails ?? []), googleEmail]) {
    const key = email?.trim().toLowerCase();
    if (key) set.add(key);
  }
  return set;
}

/** True for a message the user sent, from the main address, a send-as alias, or anything Gmail labelled SENT. */
export function isOwnMessage(message: Pick<Message, "from" | "fromSelf">, selfEmails: Set<string>): boolean {
  return Boolean(message.fromSelf) || selfEmails.has(message.from.trim().toLowerCase());
}

/** Default signature-template line — never a real person name. */
export function isSignaturePlaceholderName(name: string): boolean {
  const folded = name
    .trim()
    .toLowerCase()
    .replace(/[•∙·]/g, "·")
    .replace(/\s+/g, " ");
  return folded === "title · company";
}

export function richerName(first: string, second: string, email: string): string {
  const score = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return -10;
    if (isSignaturePlaceholderName(trimmed)) return -20;
    const local = email.split("@")[0] ?? "";
    let value = Math.min(trimmed.length, 48);
    if (trimmed.toLowerCase() !== local.toLowerCase()) value += 4;
    if (trimmed.includes(" ")) value += 8;
    if (trimmed.includes("@")) value -= 12;
    if (trimmed.includes(",")) value -= 18;
    if (trimmed.length > 36) value -= 10;
    return value;
  };
  return score(second) > score(first) ? second : first;
}

/**
 * Where a plain Reply goes when the message has a Reply-To (a no-reply address that asks for answers elsewhere).
 * Gmail does the same. Nothing for the user's own messages or when Reply-To only points back at the user.
 */
export function replyToTarget(
  message: Pick<Message, "from" | "fromSelf" | "replyTo">,
  selfEmails: Set<string>,
): string | undefined {
  if (isOwnMessage(message, selfEmails)) return undefined;
  const target = message.replyTo?.find((email) => email.includes("@") && !selfEmails.has(email.toLowerCase()));
  return target?.toLowerCase();
}
