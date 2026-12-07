import type { NameSource, Person } from "./types.js";

/** Higher wins. A manual rename (`nameLocked`) outranks all of these and is checked before them. */
export const NAME_RANK: Record<NameSource, number> = {
  local: 1,
  mention: 2,
  signature: 3,
  other: 4,
  header: 5,
  contact: 6,
};

export type NamedBy = { name: string; source: NameSource };

function localPart(email: string): string {
  return email.split("@")[0] ?? email;
}

/** True when the name is empty or only the address (or its local part) in a different coat. */
export function isPlaceholderName(name: string, email: string): boolean {
  const trimmed = name.trim();
  return !trimmed || trimmed === email || trimmed === localPart(email);
}

/** Older caches have no `nameSource`. A real-looking name there is only as trusted as a name someone else typed. */
export function nameSourceOf(person: Pick<Person, "name" | "email" | "nameSource">): NameSource {
  if (person.nameSource) return person.nameSource;
  return isPlaceholderName(person.name, person.email) ? "local" : "mention";
}

/**
 * Pick the name to keep. A stronger source replaces a weaker one. Between equal sources
 * the current name stays, unless the incoming one is fuller (has a space and the current has none).
 */
export function rankedName(current: NamedBy, incoming: NamedBy, email: string): NamedBy {
  if (isPlaceholderName(incoming.name, email)) return current;
  if (isPlaceholderName(current.name, email)) return incoming;
  const have = NAME_RANK[current.source];
  const want = NAME_RANK[incoming.source];
  if (want > have) return incoming;
  if (want < have) return current;
  if (incoming.name.includes(" ") && !current.name.includes(" ")) return incoming;
  return current;
}

/** Keep the list short: a handful of distinct names is enough to know an address is shared. */
export function addSeenName(seen: string[] | undefined, name: string): string[] | undefined {
  const trimmed = name.trim();
  if (!trimmed) return seen;
  const list = seen ?? [];
  if (list.includes(trimmed)) return list;
  return [...list, trimmed].slice(-6);
}

export function mergeSeenNames(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  let merged = a;
  for (const name of b ?? []) merged = addSeenName(merged, name);
  return merged;
}

const SHARED_ADDRESS = /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?)([._+@-]|$)/i;

/** An address whose From name changes per message: a list or a notification service. */
export function looksSharedSender(email: string, rawName: string, hasListHeaders: boolean): boolean {
  if (hasListHeaders) return true;
  if (SHARED_ADDRESS.test(email)) return true;
  return /\svia\s/i.test(rawName);
}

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

/** Initials from the first two letters-or-digits-led words, ignoring quotes, brackets and other punctuation. */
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
