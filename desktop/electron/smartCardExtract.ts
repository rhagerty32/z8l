import type { MessageSmartCard } from "./smartCardTypes.js";

export type HardExtractionInput = {
  from: string;
  subject: string;
  body: string;
};

export type HardExtractionResult = {
  confidence: number;
  card: MessageSmartCard;
};

/** Confidence at or above this shows the full card. Below shows the 55px fallback bar. */
export const SMART_CARD_CONFIDENCE_THRESHOLD = 0.72;

function senderName(from: string): string {
  return from
    .replace(/<[^>]*>/g, " ")
    .replace(/["']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter((part) => /[A-Za-z]/.test(part));
  const letters = parts.slice(0, 2).map((part) => part[0] ?? "");
  return letters.join("").toUpperCase() || "?";
}

function money(text: string): string {
  return text.match(/\$\d[\d,]*(?:\.\d{2})?/)?.[0] ?? "";
}

/** Forecast / threshold alerts carry dollar amounts, but they are not bills or receipts. */
const BUDGET_ALERT =
  /\b(?:budget\s+notification|forecasted\s+(?:cost|amount|spend)|alert\s+threshold|budgeted\s+amount|budget\s+exceeding|usage\s+threshold)\b/i;

/** Contract boilerplate lists "receipt" with order/acceptance. That is not a payment document. */
const LEGAL_RECEIPT =
  /\b(?:order,\s*receipt,\s*acceptance|acknowledge(?:ment)?\s+of\s+receipt|upon\s+receipt|in\s+its\s+receipt|receipt\s+of\s+(?:this|the))\b/i;

/** Phrases that mean this mail is the payment document itself. */
const RECEIPT_DOCUMENT =
  /\b(?:your\s+(?:e-?)?receipt|e-?receipt|receipt\s*(?:#|no\.?|number|from|for)|payment\s+receipt|purchase\s+receipt|order\s+receipt|this\s+is\s+your\s+receipt)\b/i;

function looksLikeReceipt(text: string): boolean {
  if (RECEIPT_DOCUMENT.test(text)) return true;
  if (!/\breceipt\b/i.test(text)) return false;
  return !LEGAL_RECEIPT.test(text);
}

/**
 * Reads a bill, receipt, or booking from the email text.
 * Every amount, date, and name on the card is a string from that email.
 */
export function extractSmartCardHard(input: HardExtractionInput): HardExtractionResult | null {
  const text = `${input.subject}\n${input.body}`;
  const amount = money(text);
  const vendor = senderName(input.from);
  if (!vendor || !amount) return null;
  if (BUDGET_ALERT.test(text)) return null;
  if (/\b(bill|statement|amount due|balance due)\b/i.test(text)) return billFromText(text, vendor, amount);
  if (looksLikeReceipt(text)) return receiptFromText(text, vendor, amount);
  if (/\b(booking confirmed|tour booking|reservation confirmed)\b/i.test(text)) return travelFromText(input, vendor);
  return null;
}

function billFromText(text: string, vendor: string, amount: string): HardExtractionResult {
  const due = text.match(/\bdue\s+([A-Z][a-z]{2,8}\.?\s+\d{1,2}(?:,\s+\d{4})?)/)?.[1] ?? "";
  const paid = /\bpaid\b/i.test(text);
  const overdue = /\boverdue\b/i.test(text);
  const account = text.match(/\baccount\b[^.\n]{0,60}/i)?.[0]?.replace(/\s+/g, " ").trim() ?? "";
  const period = text.match(/\bfor\s+([A-Z][a-z]+\s+service)\b/)?.[1] ?? "";
  const card: MessageSmartCard = {
    kind: "bill",
    confidence: "high",
    display: "card",
    state: paid ? "paid" : overdue ? "overdue" : "due",
    monogram: { initials: initialsOf(vendor), name: vendor, typeLabel: "Bill" },
    dueBadge: paid ? "Paid" : overdue ? "Overdue" : due ? `Due ${due}` : "Due",
    amount,
    dueLabel: paid ? "Paid" : "Due",
    dueDate: due,
    accountLine: account,
    periodLine: period,
  };
  return { confidence: 0.9, card };
}

function receiptFromText(text: string, vendor: string, amount: string): HardExtractionResult {
  const when = text.match(/\b([A-Z][a-z]{2},?\s+[A-Z][a-z]{2,8}\s+\d{1,2}(?:\s*·\s*\d{1,2}:\d{2}\s*(?:AM|PM)?)?)\b/)?.[1] ?? "";
  const lines = text
    .split(/\n|·/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => /\$\d/.test(line) && line !== amount)
    .slice(0, 6);
  return {
    confidence: 0.9,
    card: {
      kind: "receipt",
      confidence: "high",
      display: "card",
      state: "extracted",
      monogram: { initials: initialsOf(vendor), name: vendor, typeLabel: "Receipt" },
      amount,
      paidLabel: /\bpaid\b/i.test(text) ? "Paid" : "",
      when,
      lines,
    },
  };
}

function travelFromText(input: HardExtractionInput, vendor: string): HardExtractionResult | null {
  const text = `${input.subject}\n${input.body}`;
  const title = input.subject.replace(/\s+/g, " ").trim();
  const dateLine = text.match(/\b([A-Z][a-z]{2},?\s+[A-Z][a-z]{2,8}\s+\d{1,2})\b/)?.[1] ?? "";
  const confirmation = text.match(/\bconfirmation(?:\s+(?:number|#|code))?\s*[:#]?\s*([A-Z0-9-]{4,})\b/i)?.[1] ?? "";
  const meetLine = text.match(/\bmeet(?:\s+at)?\s*[:\s]\s*([^.\n]{2,40})/i)?.[1]?.trim() ?? "";
  const guests = text.match(/\b(\d+)\s+guests?\b/i)?.[1] ?? "";
  if (!title || (!dateLine && !confirmation)) return null;
  return {
    confidence: 0.9,
    card: {
      kind: "travel",
      confidence: "high",
      display: "card",
      state: "extracted",
      monogram: { initials: initialsOf(vendor), name: vendor, typeLabel: "Booking" },
      statusLabel: /\bcancel/i.test(text) ? "Canceled" : "Confirmed",
      title,
      dateLine,
      meetLine,
      guestsLine: guests,
      confirmation,
    },
  };
}

export function hardCardFromExtraction(result: HardExtractionResult): MessageSmartCard {
  const showCard = result.confidence >= SMART_CARD_CONFIDENCE_THRESHOLD;
  const card = result.card;
  return {
    ...card,
    confidence: showCard ? "high" : "low",
    display: showCard ? "card" : "fallback",
  };
}
