import { contactFieldsFromSignature, type PersonProfile } from "../electron/signatureParse.ts";
import { initialsFrom, isSignaturePlaceholderName, richerName } from "./person";
import type { NameSource, Person } from "./types";

export type { PersonProfile };
export { dedupeAddressParts, parseProfile } from "../electron/signatureParse.ts";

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

export function emptyProfile(): PersonProfile {
  return { inferredName: "", title: "", company: "", phone: "", website: "", address: "", phones: [] };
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
  const fields = contactFieldsFromSignature(profile, signature, person);
  return {
    ...person,
    name,
    initials: person.nameLocked ? person.initials : initialsFrom(name),
    ...fields,
  };
}
