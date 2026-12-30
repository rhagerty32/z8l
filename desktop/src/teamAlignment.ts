export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function domainOf(email: string): string | null {
  const parts = normalizeEmail(email).split("@");
  if (parts.length !== 2) return null;
  const domain = parts[1] ?? "";
  return domain.includes(".") ? domain : null;
}

export function isValidEmail(email: string): boolean {
  const value = normalizeEmail(email);
  const at = value.indexOf("@");
  if (at <= 0) return false;
  return domainOf(value) !== null;
}
