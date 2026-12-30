import type { Message } from "./types.ts";

/**
 * Who a message was addressed to, from the reader's point of view.
 *
 * The thread header used to show only the sender, so there was no way to tell
 * "sent to me, others Cc'd" from "I was only Cc'd". This derives the reader's
 * relation (To / Cc / Bcc / sent it / not listed) plus the organized
 * To/Cc/Bcc sections the hover popover lists.
 */

export type RecipientRelation = "to" | "cc" | "bcc" | "sent" | "unknown";

export type RecipientSection = {
  key: "to" | "cc" | "bcc";
  label: "To" | "Cc" | "Bcc";
  emails: string[];
};

export type RecipientClarity = {
  relation: RecipientRelation;
  /** Badge next to the sender name. Null when addressed to you (absence is the signal). */
  badge: "Cc" | "Bcc" | null;
  /** Header pill in the popover. Null when the reader is not listed at all. */
  pill: string | null;
  sections: RecipientSection[];
};

type AddressedMessage = Pick<Message, "recipientEmails" | "toEmails" | "ccEmails" | "bccEmails">;

function clean(emails: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails ?? []) {
    const email = raw.trim();
    const key = email.toLowerCase();
    if (!email || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

export function recipientClarity(
  message: AddressedMessage,
  selfEmails: ReadonlySet<string>,
  outgoing: boolean,
): RecipientClarity {
  const cc = clean(message.ccEmails);
  const bccAll = clean(message.bccEmails);
  // Bcc is only ever shown when the reader is allowed to see it: their own
  // sent mail (all of it), or the copy that was bcc'd to them (just them).
  const bcc = outgoing
    ? bccAll
    : bccAll.filter((email) => selfEmails.has(email.toLowerCase()));
  // Older syncs may only have the flat recipient list. Whatever is not Cc or
  // Bcc in it was To — the same derivation search uses for `to:`.
  const notTo = new Set([...cc, ...bccAll].map((email) => email.toLowerCase()));
  const to = message.toEmails?.length
    ? clean(message.toEmails)
    : clean(message.recipientEmails).filter((email) => !notTo.has(email.toLowerCase()));

  // One row per person: To wins over Cc wins over Bcc if a header repeats them.
  const placed = new Set<string>();
  const sections: RecipientSection[] = [];
  for (const [key, label, emails] of [
    ["to", "To", to],
    ["cc", "Cc", cc],
    ["bcc", "Bcc", bcc],
  ] as const) {
    const fresh = emails.filter((email) => {
      const id = email.toLowerCase();
      if (placed.has(id)) return false;
      placed.add(id);
      return true;
    });
    if (fresh.length > 0) sections.push({ key, label, emails: fresh });
  }

  const listed = (emails: string[]) =>
    emails.some((email) => selfEmails.has(email.toLowerCase()));
  const relation: RecipientRelation = outgoing
    ? "sent"
    : listed(to)
      ? "to"
      : listed(cc)
        ? "cc"
        : listed(bccAll)
          ? "bcc"
          : "unknown";

  return {
    relation,
    badge: relation === "cc" ? "Cc" : relation === "bcc" ? "Bcc" : null,
    pill:
      relation === "to"
        ? "Sent to you"
        : relation === "cc"
          ? "You were Cc'd"
          : relation === "bcc"
            ? "You were Bcc'd"
            : relation === "sent"
              ? "You sent this"
              : null,
    sections,
  };
}
