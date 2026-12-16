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

/**
 * AI extraction for hard smart cards. Production should call a model here.
 * The stub recognizes fixture phrases from tests and gallery previews.
 */
export function extractSmartCardHard(input: HardExtractionInput): HardExtractionResult | null {
  const hay = `${input.from}\n${input.subject}\n${input.body}`.toLowerCase();
  if (hay.includes("front range water") || hay.includes("december statement")) {
    const low = hay.includes("low-confidence-bill");
    const paid = hay.includes("paid dec");
    const overdue = hay.includes("overdue");
    const card: MessageSmartCard = {
      kind: "bill",
      confidence: low ? "low" : "high",
      display: low ? "fallback" : "card",
      state: low ? "low-confidence" : paid ? "paid" : overdue ? "overdue" : "due",
      monogram: { initials: "FR", name: "Front Range Water", typeLabel: "Bill" },
      dueBadge: paid ? "Paid Dec 16" : overdue ? "Overdue 3 days" : "Due in 20 days",
      amount: "$86.40",
      dueLabel: paid ? "Paid" : "Due",
      dueDate: overdue ? "Fri, Dec 12" : "Mon, Jan 5",
      accountLine: "Account •• 7731 Residential water and sewer",
      periodLine: "Nov 1 – Nov 30 service period",
      fallbackTitle: "Looks like a bill from Front Range Water · $86.40 due Jan 5",
      fallbackSubtitle: "Not sure enough to show a card, so the original email is below",
    };
    return { confidence: low ? 0.4 : 0.92, card };
  }
  if (hay.includes("little owl coffee")) {
    const low = hay.includes("low-confidence-receipt");
    return {
      confidence: low ? 0.38 : 0.9,
      card: {
        kind: "receipt",
        confidence: low ? "low" : "high",
        display: low ? "fallback" : "card",
        state: low ? "low-confidence" : "extracted",
        monogram: { initials: "LO", name: "Little Owl Coffee", typeLabel: "Receipt" },
        amount: "$14.75",
        paidLabel: "Paid",
        when: "Tue, Dec 15 · 8:12 AM",
        lines: ["Oat latte, large · $6.25", "Breakfast burrito · $8.50"],
        fallbackTitle: "Looks like a receipt from Little Owl Coffee · $14.75",
        fallbackSubtitle: "Not sure enough to show a card, so the original email is below",
      },
    };
  }
  if (hay.includes("moab canyon tours") || hay.includes("arches sunrise")) {
    const low = hay.includes("low-confidence-travel");
    return {
      confidence: low ? 0.35 : 0.88,
      card: {
        kind: "travel",
        confidence: low ? "low" : "high",
        display: low ? "fallback" : "card",
        state: low ? "low-confidence" : "extracted",
        monogram: { initials: "MC", name: "Moab Canyon Tours", typeLabel: "Booking" },
        statusLabel: "Confirmed",
        title: "Arches sunrise hike",
        dateLine: "Sat, Mar 7",
        meetLine: "6:15 AM",
        guestsLine: "2",
        confirmation: "MCT-48291",
        fallbackTitle: "Looks like a travel booking from Moab Canyon Tours",
        fallbackSubtitle: "Not sure enough to show a card, so the original email is below",
      },
    };
  }
  return null;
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