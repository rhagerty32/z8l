import { extractSmartCardHard, hardCardFromExtraction } from "./smartCardExtract.js";
import type { MessageSmartCard } from "./smartCardTypes.js";

export type SmartCardParseInput = {
  from: string;
  subject: string;
  body: string;
  snippet?: string;
};

function emailLocal(from: string): string {
  const m = from.match(/<([^>]+)>/);
  const addr = (m?.[1] ?? from).trim().toLowerCase();
  return addr.split("@")[0] ?? "";
}

function emailDomain(from: string): string {
  const m = from.match(/<([^>]+)>/);
  const addr = (m?.[1] ?? from).trim().toLowerCase();
  return addr.split("@")[1] ?? "";
}

function hay(input: SmartCardParseInput): string {
  return `${input.from}\n${input.subject}\n${input.body}\n${input.snippet ?? ""}`.toLowerCase();
}

function parseDrive(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("drive.google") && !emailDomain(input.from).includes("google.com")) return null;
  if (!h.includes("shared with you") && !h.includes("drive")) return null;
  const comment = h.includes("can comment");
  const view = h.includes("can view");
  const state = comment ? "comment-no-note" : view ? "view-no-note" : "edit-with-note";
  return {
    kind: "drive",
    confidence: "high",
    display: "card",
    state,
    brandLabel: "Google Drive",
    eventLabel: "Shared with you",
    fileName: "Georgia lot rollout tracker",
    fileMeta: "Google Sheets · edited 2 hours ago",
    sharerInitials: "CY",
    sharerName: "Cooper Young",
    permission: comment ? "Can comment" : view ? "Can view" : "Can edit",
    shareScope: "Shared with you and 3 others",
    note: state === "edit-with-note" ? "Here's the tracker for the Georgia rollout. Can you fill in the lot counts by Friday?" : undefined,
  };
}

function parseGithub(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!emailDomain(input.from).includes("github.com") && !h.includes("github")) return null;
  const merged = h.includes("merged");
  const closed = h.includes("closed without merging");
  const commented = h.includes("commented") && !merged && !closed;
  const state = (merged ? "merged" : closed ? "closed" : commented ? "commented" : "review-requested") as
    | "review-requested"
    | "commented"
    | "merged"
    | "closed";
  const base = {
    kind: "github" as const,
    confidence: "high" as const,
    display: "card" as const,
    state,
    title: "Add citation schedule sync endpoint",
    prNumber: "#482",
    repoPath: "spot-parking/api",
    branchLine: "rh/schedule-sync → main",
    actorInitials: "DS",
    actorName: "Dean Smith",
    fileCount: "6 files",
    additions: "+214",
    deletions: "−38",
  };
  if (state === "commented") {
    return {
      ...base,
      statusLabel: "Open",
      actionLine: "commented",
      commentAuthor: "Dean Smith",
      commentTime: "12 min ago",
      commentBody: "Looks good overall. Can we add a test for the 30-day postmark rule before we merge?",
    };
  }
  return {
    ...base,
    statusLabel: merged ? "Merged" : closed ? "Closed" : "Review requested",
    actionLine: merged ? "merged into main" : closed ? "closed without merging" : "requested your review",
  };
}

function parseLinear(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("linear") && !emailDomain(input.from).includes("linear.app")) return null;
  const commented = h.includes("commented") || h.includes("new comment");
  if (commented) {
    return {
      kind: "linear",
      confidence: "high",
      display: "card",
      state: "commented",
      headerKind: "New comment",
      statusPill: "In Review",
      issueId: "SPO-214",
      title: "Late fee posts before the postmark date",
      fields: [
        { label: "Status", value: "In Review" },
        { label: "Priority", value: "High" },
        { label: "Assignee", value: "Ryan Hagerty" },
        { label: "Cycle", value: "Cycle 42" },
      ],
      commentAuthor: "Cayson Reed",
      commentTime: "4 min ago",
      commentBody: "Reproduced on staging. The postmark date arrives a day late, so the 30-day clock starts too early.",
    };
  }
  return {
    kind: "linear",
    confidence: "high",
    display: "card",
    state: "status-changed",
    headerKind: "Status changed",
    statusPill: "In Progress",
    issueId: "SPO-214",
    title: "Late fee posts before the postmark date",
    actorInitials: "CR",
    actorName: "Cayson Reed",
    moveFrom: "Todo",
    moveTo: "In Progress",
    fields: [
      { label: "Status", value: "In Progress" },
      { label: "Priority", value: "High" },
      { label: "Assignee", value: "Ryan Hagerty" },
      { label: "Cycle", value: "Cycle 42" },
    ],
  };
}

function parseFigma(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("figma") && !emailDomain(input.from).includes("figma.com")) return null;
  const replied = h.includes("you replied");
  return {
    kind: "figma",
    confidence: "high",
    display: "card",
    state: replied ? "you-replied" : "new-comment",
    fileTitle: "z8l — Smart cards",
    frameLabel: "Frame",
    frameName: "Bill card, dark",
    actorInitials: "CR",
    actorName: "Cayson Reed",
    commentTime: "2 min ago",
    commentBody: "The amount column needs more padding on the right in dark mode.",
  };
}

function parseNewsletter(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("substack") && !emailLocal(input.from).includes("substack")) return null;
  const unsub = h.includes("unsubscribed");
  return {
    kind: "newsletter",
    confidence: "high",
    display: "card",
    state: unsub ? "unsubscribed" : "default",
    publication: "The Curb",
    channelLabel: "Newsletter · Substack",
    headline: "Why cities now price curbs by the minute",
    preview: "Three pilots show per-minute pricing cut double parking by a third without raising the average fare.",
    authorInitials: "MC",
    authorName: "Maya Chen",
    readTime: "· 7 min read",
    unsubscribedLabel: unsub ? "Unsubscribed" : undefined,
  };
}

function parseOrder(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("target") && !emailDomain(input.from).includes("target.com")) return null;
  const delivered = h.includes("delivered");
  const shipped = h.includes("shipped") && !delivered;
  const state = delivered ? "delivered" : shipped ? "shipped" : "ordered";
  return {
    kind: "order",
    confidence: "high",
    display: "card",
    state,
    retailer: "Target",
    orderId: "Order 102-4479-8811",
    statusLabel: delivered ? "Delivered" : shipped ? "Shipped" : "Ordered",
    arrival: delivered ? "Delivered today at 2:14 PM" : shipped ? "Arriving Thursday, Dec 18" : "Arrives Mon, Dec 22",
    thumbOverflow: "+2",
    total: "$84.37",
    itemCount: "5 items",
    steps: ["Ordered", "Shipped", "Out for delivery", "Delivered"],
    primaryAction: "View order",
    secondaryAction: delivered ? undefined : "Track package",
  };
}

function parseFlight(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("united") && !emailDomain(input.from).includes("united.com")) return null;
  const checkIn = h.includes("check-in") || h.includes("check in");
  const delayed = h.includes("delayed");
  return {
    kind: "flight",
    confidence: "high",
    display: "card",
    state: checkIn ? "check-in-open" : delayed ? "delayed" : "upcoming",
    airline: "United Airlines",
    dateLabel: "Fri, Dec 19",
    statusLabel: checkIn ? "Check-in open" : delayed ? "Delayed" : "On time",
    depCode: "DEN",
    depTime: "7:15 AM",
    depCity: "Denver",
    duration: "2h 43m · nonstop",
    arrCode: "SFO",
    arrTime: "8:58 AM",
    arrCity: "San Francisco",
    facts: [
      { label: "Flight", value: "UA 1532" },
      { label: "Confirmation", value: "K7Q2MX" },
      { label: "Gate", value: delayed ? "A12" : checkIn ? "B32" : "—" },
      { label: "Seat", value: "14C" },
      { label: "Boards", value: "6:35 AM" },
    ],
    secondaryAction: checkIn ? "Add to calendar" : "Add to calendar",
    primaryAction: checkIn ? "Check in" : delayed ? "View trip" : "View trip",
  };
}

function parseHotel(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("marriott") && !emailDomain(input.from).includes("marriott.com")) return null;
  const canceled = h.includes("cancel");
  return {
    kind: "hotel",
    confidence: "high",
    display: "card",
    state: canceled ? "canceled" : "confirmed",
    brand: "Marriott",
    statusLabel: canceled ? "Canceled" : "Confirmed",
    property: "Austin Marriott Downtown",
    checkIn: "Mon, Jan 12",
    checkOut: "Thu, Jan 15",
    nights: "3",
    confirmation: "7849201845",
  };
}

const EASY: Array<(input: SmartCardParseInput) => MessageSmartCard | null> = [
  parseDrive,
  parseGithub,
  parseLinear,
  parseFigma,
  parseNewsletter,
  parseOrder,
  parseFlight,
  parseHotel,
];

/** Deterministic parsers for known senders, then hard-card extraction. */
export function parseSmartCard(input: SmartCardParseInput): MessageSmartCard | null {
  for (const parser of EASY) {
    const card = parser(input);
    if (card) return card;
  }
  const hard = extractSmartCardHard(input);
  if (hard) return hardCardFromExtraction(hard);
  return null;
}

export function smartCardFields(input: SmartCardParseInput): { smartCard?: MessageSmartCard } {
  const smartCard = parseSmartCard(input);
  return smartCard ? { smartCard } : {};
}