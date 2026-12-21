/** Preferred send-as identity, chosen in the composer From picker. */
const KEY = "z8l.sendAsFrom";

export function preferredFromEmail(): string | undefined {
  try {
    const value = localStorage.getItem(KEY)?.trim().toLowerCase();
    return value && value.includes("@") ? value : undefined;
  } catch {
    return undefined;
  }
}

export function setPreferredFromEmail(email: string | undefined): void {
  try {
    if (email) localStorage.setItem(KEY, email.trim().toLowerCase());
    else localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
