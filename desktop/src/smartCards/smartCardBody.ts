import type { MessageSmartCard } from "./types.ts";

const EXTRACTED_DOCUMENT_KINDS = new Set(["receipt", "bill", "travel"]);

/** Receipt / bill / travel cards are read from the letter. Designed HTML should win. */
export function extractedDocumentCard(card?: { kind: string } | null): boolean {
  return Boolean(card && EXTRACTED_DOCUMENT_KINDS.has(card.kind));
}

/**
 * GitHub, notes, and other structured cards replace the letter. An extracted
 * receipt or bill does not — that HTML is the document.
 */
export function smartCardBlocksRichLayout(args: {
  stored?: { kind: string } | null;
  live?: { kind: string } | null;
}): boolean {
  if (extractedDocumentCard(args.live) || extractedDocumentCard(args.stored)) return false;
  if (args.stored) return true;
  return args.live?.kind === "notes";
}

export type SmartCardBodyPlan = {
  card: "none" | "show";
  /** When set, show this note above the stripped template body. */
  note: string | null;
  /** Hide the vendor HTML/plain template; keep card + optional note. */
  plainOnly: boolean;
};

/** Easy cards hide the notification template. Hard fallback keeps the original body visible. */
export function smartCardBodyPlan(args: {
  smartCard?: MessageSmartCard;
  body: string;
}): SmartCardBodyPlan {
  const card = args.smartCard;
  if (!card) return { card: "none", note: null, plainOnly: false };
  if (card.kind === "notes") return { card: "show", note: null, plainOnly: false };
  if (card.display === "fallback") {
    return { card: "show", note: null, plainOnly: false };
  }
  return { card: "show", note: null, plainOnly: true };
}

export function smartCardFootnote(card: MessageSmartCard): string | null {
  if (card.kind === "notes") return null;
  if (card.display === "fallback") {
    return "Not sure enough to show a card, so the original email is shown as sent.";
  }
  const hard = card.kind === "receipt" || card.kind === "bill" || card.kind === "travel";
  if (hard) return "Read by z8l from the email text. Tap \"View original\" to check it.";
  if (card.kind === "github") return "Shown as a card from GitHub. The original email is one tap away.";
  if (card.kind === "flight") return "Shown as a card from the airline's structured data. The original email is one tap away.";
  return "Show original";
}