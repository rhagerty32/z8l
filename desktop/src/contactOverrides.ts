import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi.ts";

function bridge() {
  return typeof window === "undefined" ? null : desktopAPI();
}
import { websiteFromEmail } from "./contactDomain.ts";
import { initialsFrom } from "./person.ts";
import type { Person } from "./types";

/**
 * Contact details the user typed in the contact popover's Edit mode, kept per email address.
 *
 * They are stored apart from the synced people (localStorage here, mirrored to a file in the app's
 * data folder by the main process), so a resync can never replace them. Whenever people are written
 * into app state, the overrides are laid on top, which is why they show everywhere a contact appears.
 */
export type ContactOverride = {
  name?: string;
  /** A corrected address to show. The contact is still keyed by the address in the mail. */
  email?: string;
  title?: string;
  company?: string;
  /** First phone / website / address plus any extras, in order. */
  phones?: string[];
  websites?: string[];
  addresses?: string[];
};

export type ContactOverrides = Record<string, ContactOverride>;

const STORAGE_KEY = "z8l-contact-overrides";

const LIST_FIELDS = ["phones", "websites", "addresses"] as const;
const TEXT_FIELDS = ["name", "email", "title", "company"] as const;

function cleanList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean);
  return list;
}

export function normalizeOverride(raw: unknown): ContactOverride | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const out: ContactOverride = {};
  for (const field of TEXT_FIELDS) {
    const value = source[field];
    if (typeof value === "string") out[field] = value.trim();
  }
  for (const field of LIST_FIELDS) {
    const list = cleanList(source[field]);
    if (list) out[field] = list;
  }
  return Object.keys(out).length ? out : null;
}

export function normalizeOverrides(raw: unknown): ContactOverrides {
  const out: ContactOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [email, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = email.trim().toLowerCase();
    const override = normalizeOverride(value);
    if (key && override) out[key] = override;
  }
  return out;
}

let overrides: ContactOverrides = loadFromStorage();
const listeners = new Set<() => void>();

function loadFromStorage(): ContactOverrides {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw ? normalizeOverrides(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function persist() {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    /* storage full or unavailable: the main-process copy still keeps it */
  }
  const api = bridge();
  if (api?.saveContactOverrides) void api.saveContactOverrides(overrides).catch(() => undefined);
}

/**
 * At boot, the file in the app's data folder wins when it has anything, so edits survive even if the
 * renderer's localStorage was cleared. Otherwise whatever localStorage has is copied into the file.
 */
export async function syncContactOverridesWithDisk(): Promise<void> {
  const api = bridge();
  if (!api?.loadContactOverrides) return;
  try {
    const disk = normalizeOverrides(await api.loadContactOverrides());
    if (Object.keys(disk).length) {
      overrides = disk;
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(overrides));
      } catch {
        /* ignore */
      }
      emit();
    } else if (Object.keys(overrides).length && api.saveContactOverrides) {
      await api.saveContactOverrides(overrides);
    }
  } catch {
    /* keep the localStorage copy */
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getContactOverrides(): ContactOverrides {
  return overrides;
}

export function subscribeContactOverrides(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useContactOverrides(): ContactOverrides {
  return useSyncExternalStore(subscribeContactOverrides, getContactOverrides, getContactOverrides);
}

/** Replace every override (used when the main-process copy loads at boot). */
export function replaceContactOverrides(next: ContactOverrides): void {
  overrides = normalizeOverrides(next);
  persist();
  emit();
}

export function reloadContactOverrides(): void {
  replaceContactOverrides(loadFromStorage());
}

export function setContactOverride(email: string, override: ContactOverride | null): void {
  const key = email.trim().toLowerCase();
  if (!key) return;
  const next = { ...overrides };
  const clean = override ? normalizeOverride(override) : null;
  if (clean) next[key] = clean;
  else delete next[key];
  overrides = next;
  persist();
  emit();
}

export function hasContactOverride(email: string, all: ContactOverrides = overrides): boolean {
  return Boolean(all[email.trim().toLowerCase()]);
}

/** A company domain fills an empty website. A website the user cleared stays empty. */
function presentWebsite(person: Person, override: ContactOverride | undefined): Person {
  if (person.website || override?.websites !== undefined) return person;
  const site = websiteFromEmail(person.displayEmail || person.email);
  if (!site) return person;
  return { ...person, website: site };
}

/** Lay one override on a person. Edited fields replace detected ones; an edited empty field clears it. */
export function applyContactOverride(person: Person, override: ContactOverride | undefined): Person {
  if (!override) {
    if (!person.extraPhones && !person.extraWebsites && !person.extraAddresses && !person.displayEmail && !person.hasUserEdits) {
      return presentWebsite(person, undefined);
    }
    const { extraPhones: _p, extraWebsites: _w, extraAddresses: _a, displayEmail: _d, hasUserEdits: _h, ...rest } = person;
    return presentWebsite(rest, undefined);
  }
  const next: Person = { ...person, hasUserEdits: true };
  if (override.name !== undefined && override.name) {
    next.name = override.name;
    next.initials = initialsFrom(override.name);
  }
  if (override.email !== undefined) {
    if (override.email && override.email.toLowerCase() !== person.email.toLowerCase()) next.displayEmail = override.email;
    else delete next.displayEmail;
  }
  for (const field of ["title", "company"] as const) {
    if (override[field] === undefined) continue;
    if (override[field]) next[field] = override[field];
    else delete next[field];
  }
  const lists = [
    ["phones", "phone", "extraPhones"],
    ["websites", "website", "extraWebsites"],
    ["addresses", "address", "extraAddresses"],
  ] as const;
  for (const [listKey, firstKey, extraKey] of lists) {
    const list = override[listKey];
    if (list === undefined) continue;
    if (list.length) next[firstKey] = list[0];
    else delete next[firstKey];
    if (list.length > 1) next[extraKey] = list.slice(1);
    else delete next[extraKey];
    if (listKey === "phones") delete next.signaturePhones;
  }
  return presentWebsite(next, override);
}

/** Apply every override to a people map. Returns the same object when nothing changes. */
export function applyContactOverrides(
  people: Record<string, Person>,
  all: ContactOverrides = overrides,
): Record<string, Person> {
  let changed = false;
  const next: Record<string, Person> = {};
  for (const [key, person] of Object.entries(people)) {
    const override = all[key.toLowerCase()] ?? all[(person.email ?? "").toLowerCase()];
    const applied = applyContactOverride(person, override);
    if (applied !== person) changed = true;
    next[key] = applied;
  }
  return changed ? next : people;
}
