import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi.ts";

function bridge() {
  return typeof window === "undefined" ? null : desktopAPI();
}

/**
 * Private notes about a contact, typed on the contact page.
 *
 * Local only, like contact overrides: localStorage here, mirrored to a file
 * in the app's data folder by the main process. Never synced to Gmail or
 * Spaces, so a resync can never replace or leak them.
 */
export type ContactNote = {
  text: string;
  /** Epoch ms of the last edit, for the "Saved" indicator. */
  updatedAt: number;
};

export type ContactNotes = Record<string, ContactNote>;

const STORAGE_KEY = "z8l-contact-notes";
const MAX_TEXT = 20_000;

export function normalizeContactNotes(raw: unknown): ContactNotes {
  const out: ContactNotes = {};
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

let notes: ContactNotes = loadFromStorage();
const listeners = new Set<() => void>();

function loadFromStorage(): ContactNotes {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw ? normalizeContactNotes(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function persist() {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    /* storage full or unavailable: the main-process copy still keeps it */
  }
  const api = bridge();
  if (api?.saveContactNotes) void api.saveContactNotes(notes).catch(() => undefined);
}

/**
 * At boot, the file in the app's data folder wins when it has anything, so
 * notes survive even if the renderer's localStorage was cleared. Otherwise
 * whatever localStorage has is copied into the file.
 */
export async function syncContactNotesWithDisk(): Promise<void> {
  const api = bridge();
  if (!api?.loadContactNotes) return;
  try {
    const disk = normalizeContactNotes(await api.loadContactNotes());
    if (Object.keys(disk).length) {
      notes = disk;
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(notes));
      } catch {
        /* ignore */
      }
      emit();
    } else if (Object.keys(notes).length && api.saveContactNotes) {
      await api.saveContactNotes(notes);
    }
  } catch {
    /* keep the localStorage copy */
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getContactNotes(): ContactNotes {
  return notes;
}

export function reloadContactNotes(): void {
  notes = loadFromStorage();
  persist();
  emit();
}

export function getContactNote(email: string): ContactNote | undefined {
  return notes[email.trim().toLowerCase()];
}

export function subscribeContactNotes(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useContactNotes(): ContactNotes {
  return useSyncExternalStore(subscribeContactNotes, getContactNotes, getContactNotes);
}

/** Save (or clear, with empty text) the note for one address. Returns the stored note. */
export function setContactNote(email: string, text: string, now = Date.now()): ContactNote | undefined {
  const key = email.trim().toLowerCase();
  if (!key) return undefined;
  const clean = text.slice(0, MAX_TEXT);
  const next = { ...notes };
  if (clean.trim()) next[key] = { text: clean, updatedAt: now };
  else delete next[key];
  notes = next;
  persist();
  emit();
  return notes[key];
}
