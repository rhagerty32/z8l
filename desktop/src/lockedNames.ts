const STORAGE_KEY = "z8l-locked-names";

export type LockedNames = Record<string, string>;

export function loadLockedNames(): LockedNames {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next: LockedNames = {};
    for (const [email, name] of Object.entries(parsed)) {
      if (typeof name === "string" && name.trim()) next[email.toLowerCase()] = name.trim();
    }
    return next;
  } catch {
    return {};
  }
}

export function saveLockedName(email: string, name: string): void {
  const key = email.toLowerCase();
  const next = { ...loadLockedNames(), [key]: name.trim() };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}
