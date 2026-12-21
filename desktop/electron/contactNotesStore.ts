import fs from "node:fs";
import { writeFileAtomic } from "./atomicFile.js";

/**
 * Private notes about a contact, typed on the contact page, kept per email
 * address in their own file in the app's data folder. Local only: never
 * synced to Gmail or Spaces, and separate from the mail cache so a resync
 * or a rebuilt mailbox never drops them.
 */
let notesPath: (() => string) | null = null;

/** main.ts points this at the app's data folder; tests can point it at a temp folder. */
export function setContactNotesPath(resolve: () => string): void {
  notesPath = resolve;
}

function file(): string {
  if (!notesPath) throw new Error("contact notes path is not set");
  return notesPath();
}

export type StoredContactNote = {
  text: string;
  /** Epoch ms of the last edit, for the "Saved" indicator. */
  updatedAt: number;
};

const MAX_TEXT = 20_000;

export function sanitizeContactNotes(raw: unknown): Record<string, StoredContactNote> {
  const out: Record<string, StoredContactNote> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [email, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = email.trim().toLowerCase();
    if (!key || !value || typeof value !== "object") continue;
    const source = value as Record<string, unknown>;
    if (typeof source.text !== "string") continue;
    const text = source.text.slice(0, MAX_TEXT);
    if (!text.trim()) continue;
    const updatedAt =
      typeof source.updatedAt === "number" && Number.isFinite(source.updatedAt) ? source.updatedAt : 0;
    out[key] = { text, updatedAt };
  }
  return out;
}

export function loadContactNotes(): Record<string, StoredContactNote> {
  try {
    return sanitizeContactNotes(JSON.parse(fs.readFileSync(file(), "utf8")));
  } catch {
    return {};
  }
}

export function saveContactNotes(raw: unknown): Record<string, StoredContactNote> {
  const clean = sanitizeContactNotes(raw);
  writeFileAtomic(file(), JSON.stringify(clean, null, 2));
  return clean;
}
