import { useSyncExternalStore } from "react";
import { emailHtmlFromEditor } from "./editorSettings.ts";
import {
  defaultSignature,
  isPlaceholder,
  type MailSignature,
} from "./mailSignature.ts";
import {
  cleanLibrary,
  emptyLibrary,
  migrateLegacy,
  signedBody,
  type SignatureLibrary,
} from "./signatureLibrary.ts";

/** v1: one signature. Read once to migrate; never written or removed here, so nothing is lost. */
const LEGACY_KEY = "z8l-signature";
/** v2: several signatures, chosen per account. */
export const LIBRARY_KEY = "z8l-signatures";
const listeners = new Set<() => void>();

/**
 * Loads the saved v1 signature. Rules (idempotent, no version flag):
 * - no saved key: the default, which is off;
 * - saved key: keep the stored `enabled` (an explicit choice);
 * - saved key whose content is still the placeholder template: force off and
 *   write that back once so Settings shows the real state.
 */
export function loadSignature(): MailSignature {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return defaultSignature();
    const parsed = JSON.parse(raw) as Partial<MailSignature>;
    const loaded: MailSignature = {
      ...defaultSignature(),
      ...parsed,
      blocks: parsed.blocks ?? defaultSignature().blocks,
    };
    if (loaded.enabled && isPlaceholder(loaded)) {
      const off = { ...loaded, enabled: false };
      try {
        localStorage.setItem(LEGACY_KEY, JSON.stringify(off));
      } catch {
        // Storage full or unavailable: still load it switched off.
      }
      return off;
    }
    return loaded;
  } catch {
    return defaultSignature();
  }
}

/**
 * Loads the signature library. First run on v2 migrates the v1 signature (if any) and saves the
 * result under the new key. A corrupt v2 value falls back to a fresh migration from v1.
 */
export function loadLibrary(): SignatureLibrary {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (raw) {
      const clean = cleanLibrary(JSON.parse(raw));
      if (clean) return clean;
    }
  } catch {
    // Fall through to a migration.
  }
  let lib: SignatureLibrary;
  try {
    lib = migrateLegacy(localStorage.getItem(LEGACY_KEY) ? loadSignature() : null);
  } catch {
    lib = emptyLibrary();
  }
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(lib));
  } catch {
    // Storage unavailable: keep it in memory.
  }
  return lib;
}

let library: SignatureLibrary = loadLibrary();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeLibrary(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLibrary() {
  return library;
}

export function setLibrary(next: SignatureLibrary | ((prev: SignatureLibrary) => SignatureLibrary)) {
  library = typeof next === "function" ? next(library) : next;
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
  } catch {
    // Storage full: the change still applies for this session.
  }
  emit();
}

/** Settings sync reads this key through the localStorage wrapper in settingsSyncApply. */
export function signatureLibraryStorageKey() {
  return LIBRARY_KEY;
}

/** Re-read storage (tests and the UI preview harness). */
export function reloadLibrary() {
  library = loadLibrary();
  emit();
}

export function useLibrary() {
  return useSyncExternalStore(subscribeLibrary, getLibrary, getLibrary);
}

/** The outgoing body with the signature this account uses for new messages or replies. */
export function signForSend(account: string | null | undefined, html: string, isReply: boolean): string {
  return signedBody(library, account, emailHtmlFromEditor(html), isReply);
}
