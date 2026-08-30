export function initialsFrom(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0] ?? "");
  return letters.join("").toUpperCase() || "?";
}

/** First name for greetings — ignores titles and credentials after a comma. */
export function givenNameFrom(name: string): string {
  const junk = new Set([
    "regards",
    "thanks",
    "thank",
    "best",
    "cheers",
    "sent",
    "from",
    "hello",
    "hi",
  ]);
  const parts = name.split(",").map((part) => part.trim());
  for (const part of parts) {
    const token = part.split(/\s+/)[0] ?? part;
    if (token.includes("@")) continue;
    const folded = token.toLowerCase().replace(/^[^\w]+|[^\w]+$/g, "");
    if (junk.has(folded)) continue;
    if (token.length >= 2) return token;
  }
  return name.split(/\s+/)[0] ?? name;
}

/** Default signature-template line — never a real person name. */
export function isSignaturePlaceholderName(name: string): boolean {
  const folded = name
    .trim()
    .toLowerCase()
    .replace(/[•∙·]/g, "·")
    .replace(/\s+/g, " ");
  return folded === "title · company";
}

export function richerName(first: string, second: string, email: string): string {
  const score = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return -10;
    if (isSignaturePlaceholderName(trimmed)) return -20;
    const local = email.split("@")[0] ?? "";
    let value = Math.min(trimmed.length, 48);
    if (trimmed.toLowerCase() !== local.toLowerCase()) value += 4;
    if (trimmed.includes(" ")) value += 8;
    if (trimmed.includes("@")) value -= 12;
    if (trimmed.includes(",")) value -= 18;
    if (trimmed.length > 36) value -= 10;
    return value;
  };
  return score(second) > score(first) ? second : first;
}
