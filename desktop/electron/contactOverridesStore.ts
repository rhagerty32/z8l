import fs from "node:fs";
import { writeFileAtomic } from "./atomicFile.js";

/**
 * Contact popover edits, kept per email address in their own file in the app's data folder.
 * Separate from the mail cache, so a resync or a rebuilt mailbox never drops them.
 */
let overridesPath: (() => string) | null = null;

/** main.ts points this at the app's data folder; tests can point it at a temp folder. */
export function setContactOverridesPath(resolve: () => string): void {
  overridesPath = resolve;
}

function file(): string {
  if (!overridesPath) throw new Error("contact overrides path is not set");
  return overridesPath();
}

export type StoredContactOverride = {
  name?: string;
  email?: string;
  title?: string;
  company?: string;
  phones?: string[];
  websites?: string[];
  addresses?: string[];
};

const TEXT = ["name", "email", "title", "company"] as const;
const LISTS = ["phones", "websites", "addresses"] as const;

export function sanitizeContactOverrides(raw: unknown): Record<string, StoredContactOverride> {
  const out: Record<string, StoredContactOverride> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [email, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = email.trim().toLowerCase();
    if (!key || !value || typeof value !== "object") continue;
    const source = value as Record<string, unknown>;
    const entry: StoredContactOverride = {};
    for (const field of TEXT) {
      if (typeof source[field] === "string") entry[field] = (source[field] as string).trim().slice(0, 500);
    }
    for (const field of LISTS) {
      const list = source[field];
      if (Array.isArray(list)) {
        entry[field] = list
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().slice(0, 500))
          .filter(Boolean)
          .slice(0, 20);
      }
    }
    if (Object.keys(entry).length) out[key] = entry;
  }
  return out;
}

export function loadContactOverrides(): Record<string, StoredContactOverride> {
  try {
    return sanitizeContactOverrides(JSON.parse(fs.readFileSync(file(), "utf8")));
  } catch {
    return {};
  }
}

export function saveContactOverrides(raw: unknown): Record<string, StoredContactOverride> {
  const clean = sanitizeContactOverrides(raw);
  writeFileAtomic(file(), JSON.stringify(clean, null, 2));
  return clean;
}
