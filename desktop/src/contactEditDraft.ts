import type { ContactOverride } from "./contactOverrides";
import type { Person } from "./types";

/** What the popover's edit form holds while the user types. */
export type ContactEditDraft = {
  name: string;
  email: string;
  title: string;
  company: string;
  phones: string[];
  websites: string[];
  addresses: string[];
};

export function draftFromPerson(person: Person): ContactEditDraft {
  return {
    name: person.name ?? "",
    email: person.displayEmail ?? person.email ?? "",
    title: person.title ?? "",
    company: person.company ?? "",
    phones: [person.phone ?? "", ...(person.extraPhones ?? [])],
    websites: [person.website ?? "", ...(person.extraWebsites ?? [])],
    addresses: [person.address ?? "", ...(person.extraAddresses ?? [])],
  };
}

const clean = (value: string) => value.replace(/\s+/g, " ").trim();

function cleanList(list: string[]): string[] {
  const out: string[] = [];
  for (const item of list.map(clean)) {
    if (item && !out.some((other) => other.toLowerCase() === item.toLowerCase())) out.push(item);
  }
  return out;
}

/**
 * Turn the form into an override. Only fields the user changed are stored, so later improvements to
 * what z8l detects still show for everything the user did not touch.
 */
export function overrideFromDraft(
  draft: ContactEditDraft,
  detected: ContactEditDraft,
  previous: ContactOverride | undefined,
  keyEmail: string,
): ContactOverride | null {
  const out: ContactOverride = { ...(previous ?? {}) };
  const text = (field: "name" | "title" | "company") => {
    const value = clean(draft[field]);
    if (value !== clean(detected[field])) out[field] = value;
  };
  text("name");
  text("title");
  text("company");
  const email = clean(draft.email);
  if (email.toLowerCase() !== clean(detected.email).toLowerCase()) out.email = email;
  for (const field of ["phones", "websites", "addresses"] as const) {
    const value = cleanList(draft[field]);
    const base = cleanList(detected[field]);
    if (value.length !== base.length || value.some((item, index) => item !== base[index])) out[field] = value;
  }
  // A corrected email equal to the contact's own address is not an edit.
  if (out.email !== undefined && out.email.toLowerCase() === keyEmail.toLowerCase()) delete out.email;
  return Object.keys(out).length ? out : null;
}

/** Add an empty slot after the last entry of a list. */
export function addDraftEntry(list: string[]): string[] {
  return [...list, ""];
}

/** Remove one entry. The first slot always stays so the field can be typed into again. */
export function removeDraftEntry(list: string[], index: number): string[] {
  const next = list.filter((_, i) => i !== index);
  return next.length ? next : [""];
}
