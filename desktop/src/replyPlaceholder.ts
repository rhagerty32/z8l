import { givenNameFrom } from "./person.ts";

export type PlaceholderRecipient = { name?: string | null; email: string };

function firstName(recipient: PlaceholderRecipient): string {
  const name = recipient.name?.trim();
  if (name && !name.includes("@")) {
    const given = givenNameFrom(name);
    if (given) return given;
  }
  const local = recipient.email.split("@")[0]?.trim() ?? "";
  const first = local.split(/[._-]+/).filter(Boolean)[0] ?? "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
}

/** "Reply to Cooper, Dean +2 more" — first names, max two shown. */
export function replyPlaceholderText(recipients: PlaceholderRecipient[]): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const recipient of recipients) {
    const key = recipient.email.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const name = firstName(recipient);
    if (name) names.push(name);
  }
  if (names.length === 0) return "Reply…";
  if (names.length === 1) return `Reply to ${names[0]}`;
  if (names.length === 2) return `Reply to ${names[0]}, ${names[1]}`;
  return `Reply to ${names[0]}, ${names[1]} +${names.length - 2} more`;
}
