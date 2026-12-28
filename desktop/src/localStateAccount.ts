/**
 * Which account renderer-local state (snoozes, waiting dismissals, mutes,
 * recent searches) belongs to. The mail store sets this on every snapshot;
 * modules that keep per-account localStorage subscribe and reload their
 * slice instead of leaking one account's state into the next.
 *
 * Legacy unscoped keys are claimed by the first account seen after upgrade:
 * the value moves to that account's scoped key and the legacy key is
 * removed, so a later account switch starts empty instead of inheriting it.
 */

let currentAccount: string | null = null;
const listeners = new Set<(account: string | null, previous: string | null) => void>();

export function localStateAccount(): string | null {
  return currentAccount;
}

export function subscribeLocalStateAccount(
  listener: (account: string | null, previous: string | null) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Returns true when the account actually changed. */
export function setLocalStateAccount(email: string | null | undefined): boolean {
  const next = email?.trim().toLowerCase() || null;
  if (next === currentAccount) return false;
  const previous = currentAccount;
  currentAccount = next;
  for (const listener of listeners) listener(next, previous);
  return true;
}

/** Storage key for `base` under the current account (legacy key when signed out / unknown). */
export function scopedStorageKey(base: string): string {
  return currentAccount ? `${base}:${currentAccount}` : base;
}

/**
 * Move a legacy unscoped value to the current account's scoped key, once.
 * No-op when signed out, when a scoped value already exists, or when there
 * is no legacy value to claim.
 */
export function claimLegacyStorage(base: string): void {
  if (!currentAccount || typeof localStorage === "undefined") return;
  try {
    const scoped = scopedStorageKey(base);
    if (localStorage.getItem(scoped) !== null) return;
    const legacy = localStorage.getItem(base);
    if (legacy === null) return;
    localStorage.setItem(scoped, legacy);
    localStorage.removeItem(base);
  } catch {
    /* storage unavailable: state stays in memory for this session */
  }
}
