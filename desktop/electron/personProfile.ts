import { NAME_RANK, nameSourceOf } from "./personNames.js";
import { contactFieldsFromSignature, type PersonProfile } from "./signatureParse.js";
import type { Person } from "./types.js";

export type { PersonProfile };
export { dedupeAddressParts, parseProfile } from "./signatureParse.js";

export type ProfileOptions = {
  /** The person is the account owner (or a send-as alias). Their name is never taken from a signature. */
  isSelf?: boolean;
};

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
  const fields = contactFieldsFromSignature(profile, signature, person);
  return {
    ...person,
    name,
    initials: person.nameLocked ? person.initials : initialsFrom(name),
    ...fields,
  };
}

function initialsFrom(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "?";
}

function isSignaturePlaceholderName(name: string): boolean {
  const folded = name.trim().toLowerCase().replace(/[•∙·]/g, "·").replace(/\s+/g, " ");
  return folded === "title · company";
}

function richerName(first: string, second: string, email: string): string {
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
