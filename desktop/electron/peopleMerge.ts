import { hashedColor, initialsFrom } from "./gmailMap.js";
import { mergeSeenNames, nameSourceOf, rankedName } from "./personNames.js";
import { laterStamp } from "./recentRecipients.js";
import type { MailCache, Person } from "./types.js";

/**
 * Fold the people of a freshly mapped batch into the cached ones. A manual rename is never replaced;
 * otherwise the stronger name source wins, and initials always describe the name that was kept.
 */
export function mergeIncomingPeople(
  existing: MailCache["people"],
  incoming: Person[],
): MailCache["people"] {
  const people = { ...existing };
  for (const person of incoming) {
    const prev = people[person.email];
    if (!prev) {
      people[person.email] = person;
      continue;
    }
    const locked = Boolean(prev.nameLocked);
    const kept = locked
      ? { name: prev.name, source: nameSourceOf(prev) }
      : rankedName(
          { name: prev.name, source: nameSourceOf(prev) },
          { name: person.name, source: nameSourceOf(person) },
          person.email,
        );
    people[person.email] = {
      ...prev,
      ...person,
      name: kept.name,
      nameSource: kept.source,
      seenNames: mergeSeenNames(prev.seenNames, person.seenNames),
      // The initials always describe the name that was kept, never the one that lost.
      initials: locked ? prev.initials : initialsFrom(kept.name),
      nameLocked: locked || Boolean(person.nameLocked),
      title: prev.signatureLocked ? prev.title : person.title || prev.title,
      company: prev.signatureLocked ? prev.company : person.company || prev.company,
      phone: prev.signatureLocked ? prev.phone : person.phone || prev.phone,
      website: prev.signatureLocked ? prev.website : person.website || prev.website,
      address: prev.signatureLocked ? prev.address : person.address || prev.address,
      signatureText: prev.signatureLocked ? prev.signatureText : person.signatureText || prev.signatureText,
      signaturePhones: prev.signatureLocked ? prev.signaturePhones : person.signaturePhones || prev.signaturePhones,
      signatureLocked: prev.signatureLocked || person.signatureLocked,
      pictureURL: person.pictureURL || prev.pictureURL,
      lastEmailedAt: laterStamp(prev.lastEmailedAt, person.lastEmailedAt),
    };
  }
  return people;
}

/**
 * Apply Google contact names. `saved` lists the emails whose name is from a saved contact
 * (the strongest source); the rest are "Other contacts" names, which still beat names that
 * strangers typed in To/Cc but never a saved contact or the person's own From header.
 */
export function applyDirectoryNames(
  cache: MailCache,
  names: Record<string, string>,
  saved: readonly string[] = [],
): MailCache {
  const entries = Object.entries(names);
  if (entries.length === 0) return cache;
  const savedSet = new Set(saved.map((email) => email.toLowerCase()));
  const people = { ...cache.people };
  let changed = false;
  for (const [email, name] of entries) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const key = email.toLowerCase();
    const prev = people[key];
    if (prev?.nameLocked) continue;
    const incoming = { name: trimmed, source: savedSet.has(key) ? ("contact" as const) : ("other" as const) };
    // The contact list is the authority for its own entries, so a newer name from the
    // same kind of source replaces the old one. Against other sources, rank decides.
    const next =
      !prev || nameSourceOf(prev) === incoming.source
        ? incoming
        : rankedName({ name: prev.name, source: nameSourceOf(prev) }, incoming, key);
    const person: Person = {
      ...prev,
      name: next.name,
      nameSource: next.source,
      email: key,
      initials: initialsFrom(next.name),
      color: prev?.color ?? hashedColor(key),
    };
    if (prev && prev.name === person.name && prev.nameSource === person.nameSource && prev.initials === person.initials) continue;
    people[key] = person;
    changed = true;
  }
  return changed ? { ...cache, people } : cache;
}

